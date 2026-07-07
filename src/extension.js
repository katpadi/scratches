const path = require('path');
const vscode = require('vscode');

const OPEN_COMMAND = 'cursorGlobalScratches.open';
const NEW_COMMAND = 'cursorGlobalScratches.new';
const REVEAL_COMMAND = 'cursorGlobalScratches.revealStorage';
const SIDEBAR_OPEN_COMMAND = 'cursorGlobalScratches.sidebarOpen';
const SIDEBAR_NEW_COMMAND = 'cursorGlobalScratches.sidebarNew';
const SCRATCHES_VIEW = 'cursorGlobalScratches.views.scratches';
const SCRATCHES_FOLDER = 'scratches';

let panel;
let activeScratch;
let scratchesProvider;
const pendingSaves = new Map();

function activate(context) {
  scratchesProvider = new ScratchesProvider(context);

  context.subscriptions.push(
    vscode.window.registerTreeDataProvider(SCRATCHES_VIEW, scratchesProvider),
    vscode.commands.registerCommand(OPEN_COMMAND, (scratchName) => openScratchCommand(context, scratchName)),
    vscode.commands.registerCommand(NEW_COMMAND, () => createScratch(context)),
    vscode.commands.registerCommand(REVEAL_COMMAND, () => revealStorage(context)),
    vscode.commands.registerCommand(SIDEBAR_OPEN_COMMAND, () => openScratchFromPicker(context)),
    vscode.commands.registerCommand(SIDEBAR_NEW_COMMAND, () => createScratch(context))
  );
}

async function deactivate() {
  await flushPendingSaves();
}

async function openScratchFromPicker(context) {
  await ensureStorage(context);
  const scratches = await listScratches(context);

  if (scratches.length === 0) {
    const scratchName = getDefaultScratchName();
    await ensureScratchFile(context, scratchName);
    await openScratch(context, scratchName);
    refreshScratches();
    return;
  }

  const picked = await vscode.window.showQuickPick(
    [
      { label: '$(add) New Scratch', name: undefined },
      ...scratches.map((name) => ({ label: name, name }))
    ],
    { placeHolder: 'Open a global scratch' }
  );

  if (!picked) {
    return;
  }

  if (!picked.name) {
    await createScratch(context);
    return;
  }

  await openScratch(context, picked.name);
}

async function openScratchCommand(context, scratchName) {
  if (typeof scratchName === 'string' && sanitizeScratchName(scratchName)) {
    await openScratch(context, scratchName);
    return;
  }

  await openScratchFromPicker(context);
}

async function createScratch(context) {
  await ensureStorage(context);
  const typedName = await vscode.window.showInputBox({
    prompt: 'Name this scratch',
    placeHolder: 'scratch.txt',
    validateInput(value) {
      return sanitizeScratchName(value) ? undefined : 'Use a file name like notes.txt.';
    }
  });

  if (!typedName) {
    return;
  }

  const scratchName = sanitizeScratchName(typedName);
  await ensureScratchFile(context, scratchName);
  await openScratch(context, scratchName);
  refreshScratches();
}

async function openScratch(context, scratchName) {
  await ensureStorage(context);
  await flushPendingSave(activeScratch);
  activeScratch = sanitizeScratchName(scratchName) || getDefaultScratchName();
  const storageFile = getScratchUri(context, activeScratch);

  if (panel) {
    panel.title = activeScratch;
    panel.reveal(vscode.ViewColumn.Beside);
    panel.webview.postMessage({
      type: 'hydrate',
      name: activeScratch,
      value: await readScratch(storageFile)
    });
    return;
  }

  panel = vscode.window.createWebviewPanel(
    'cursorGlobalScratches',
    activeScratch,
    vscode.ViewColumn.Beside,
    {
      enableScripts: true,
      retainContextWhenHidden: true
    }
  );

  panel.iconPath = vscode.Uri.joinPath(context.extensionUri, 'media', 'icon.svg');
  panel.webview.html = getWebviewHtml(panel.webview);

  panel.onDidDispose(() => {
    panel = undefined;
  }, null, context.subscriptions);

  panel.webview.onDidReceiveMessage(async (message) => {
    if (!message || typeof message !== 'object') {
      return;
    }

    if (message.type === 'ready') {
      panel.webview.postMessage({
        type: 'hydrate',
        name: activeScratch,
        value: await readScratch(getScratchUri(context, activeScratch))
      });
      return;
    }

    if (message.type === 'choose') {
      await openScratchFromPicker(context);
      return;
    }

    if (message.type === 'new') {
      await createScratch(context);
      return;
    }

    if (message.type === 'save' && typeof message.value === 'string') {
      scheduleSave(context, activeScratch, message.value);
    }
  }, null, context.subscriptions);
}

async function revealStorage(context) {
  await ensureStorage(context);
  const displayPath = getScratchesFolder(context).fsPath || getScratchesFolder(context).toString();

  await vscode.env.clipboard.writeText(displayPath);
  vscode.window.showInformationMessage(`Scratches storage path copied: ${displayPath}`);
}

async function ensureStorage(context) {
  await vscode.workspace.fs.createDirectory(getScratchesFolder(context));
}

function getScratchesFolder(context) {
  return vscode.Uri.joinPath(context.globalStorageUri, SCRATCHES_FOLDER);
}

function getScratchUri(context, scratchName) {
  return vscode.Uri.joinPath(getScratchesFolder(context), sanitizeScratchName(scratchName));
}

function getDefaultScratchName() {
  const config = vscode.workspace.getConfiguration('cursorGlobalScratches');
  return sanitizeScratchName(config.get('defaultFileName', 'scratch.txt')) || 'scratch.txt';
}

function sanitizeScratchName(value) {
  const trimmed = String(value || '').trim();

  if (!trimmed) {
    return undefined;
  }

  let name = path.basename(trimmed).replace(/[<>:"/\\|?*]/g, '-');

  if (!name) {
    return undefined;
  }

  if (path.extname(name)) {
    return name.toLowerCase().endsWith('.txt') ? name : undefined;
  }

  return `${name}.txt`;
}

async function listScratches(context) {
  const entries = await vscode.workspace.fs.readDirectory(getScratchesFolder(context));

  return entries
    .filter(([name, type]) => type === vscode.FileType.File && name.toLowerCase().endsWith('.txt'))
    .map(([name]) => name)
    .sort((a, b) => a.localeCompare(b));
}

async function readScratch(storageFile) {
  try {
    const data = await vscode.workspace.fs.readFile(storageFile);
    return Buffer.from(data).toString('utf8');
  } catch (error) {
    if (error && error.code === 'FileNotFound') {
      return '';
    }

    throw error;
  }
}

async function ensureScratchFile(context, scratchName) {
  const storageFile = getScratchUri(context, scratchName);

  try {
    await vscode.workspace.fs.stat(storageFile);
  } catch (error) {
    if (error && error.code === 'FileNotFound') {
      await writeScratch(storageFile, '');
      return;
    }

    throw error;
  }
}

function scheduleSave(context, scratchName, value) {
  const config = vscode.workspace.getConfiguration('cursorGlobalScratches');
  const delay = config.get('autoSaveDelayMs', 400);
  const savedScratchName = sanitizeScratchName(scratchName);

  if (!savedScratchName) {
    return;
  }

  const pendingSave = pendingSaves.get(savedScratchName);

  if (pendingSave) {
    clearTimeout(pendingSave.timer);
  }

  const uri = getScratchUri(context, savedScratchName);
  const timer = setTimeout(async () => {
    const latestPendingSave = pendingSaves.get(savedScratchName);

    if (!latestPendingSave) {
      return;
    }

    pendingSaves.delete(savedScratchName);

    try {
      await writeScratch(latestPendingSave.uri, latestPendingSave.value);

      if (panel && activeScratch === savedScratchName) {
        panel.webview.postMessage({ type: 'saved', savedAt: new Date().toLocaleTimeString() });
      }

      refreshScratches();
    } catch (error) {
      vscode.window.showErrorMessage(`Failed to save scratch "${savedScratchName}".`);
      console.error(error);
    }
  }, delay);

  pendingSaves.set(savedScratchName, { timer, uri, value });
}

async function flushPendingSave(scratchName) {
  const savedScratchName = sanitizeScratchName(scratchName);

  if (!savedScratchName) {
    return;
  }

  const pendingSave = pendingSaves.get(savedScratchName);

  if (!pendingSave) {
    return;
  }

  clearTimeout(pendingSave.timer);
  pendingSaves.delete(savedScratchName);
  await writeScratch(pendingSave.uri, pendingSave.value);
  refreshScratches();
}

async function flushPendingSaves() {
  await Promise.all(Array.from(pendingSaves.keys(), (scratchName) => flushPendingSave(scratchName)));
}

async function writeScratch(storageFile, value) {
  await vscode.workspace.fs.writeFile(storageFile, Buffer.from(value, 'utf8'));
}

function refreshScratches() {
  if (scratchesProvider) {
    scratchesProvider.refresh();
  }
}

class ScratchesProvider {
  constructor(context) {
    this.context = context;
    this.onDidChangeTreeDataEmitter = new vscode.EventEmitter();
    this.onDidChangeTreeData = this.onDidChangeTreeDataEmitter.event;
  }

  refresh() {
    this.onDidChangeTreeDataEmitter.fire();
  }

  getTreeItem(scratchName) {
    const item = new vscode.TreeItem(scratchName, vscode.TreeItemCollapsibleState.None);
    item.command = {
      command: OPEN_COMMAND,
      title: 'Open Scratch',
      arguments: [scratchName]
    };
    item.contextValue = 'scratch';
    item.iconPath = new vscode.ThemeIcon('note');
    item.tooltip = scratchName;
    return item;
  }

  async getChildren() {
    await ensureStorage(this.context);
    return listScratches(this.context);
  }
}

function getWebviewHtml(webview) {
  const nonce = getNonce();

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${webview.cspSource} 'unsafe-inline'; script-src 'nonce-${nonce}';">
  <title>Global Scratches</title>
  <style>
    :root {
      color-scheme: light dark;
      --surface: var(--vscode-editor-background);
      --text: var(--vscode-editor-foreground);
      --muted: var(--vscode-descriptionForeground);
      --border: var(--vscode-panel-border);
      --accent: var(--vscode-focusBorder);
      --button: var(--vscode-button-background);
      --button-text: var(--vscode-button-foreground);
      --button-hover: var(--vscode-button-hoverBackground);
      --toolbar-bg: var(--vscode-editorWidget-background);
    }

    * {
      box-sizing: border-box;
    }

    body {
      margin: 0;
      height: 100vh;
      overflow: hidden;
      background: var(--surface);
      color: var(--text);
      font-family: var(--vscode-font-family);
    }

    .shell {
      display: grid;
      grid-template-rows: 1fr;
      height: 100vh;
      position: relative;
    }

    header {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      position: absolute;
      top: 8px;
      right: 10px;
      z-index: 1;
      min-height: 28px;
      padding: 2px;
      border: 1px solid transparent;
      border-radius: 4px;
      background: var(--toolbar-bg);
      color: var(--muted);
      font-size: 12px;
      opacity: 0.28;
      transition: opacity 120ms ease, border-color 120ms ease;
    }

    header:hover,
    header:focus-within {
      opacity: 1;
      border-color: var(--border);
    }

    .actions {
      display: flex;
      align-items: center;
      flex: 0 0 auto;
      gap: 8px;
    }

    button {
      height: 24px;
      width: 24px;
      padding: 0;
      border: 0;
      border-radius: 2px;
      background: transparent;
      color: var(--muted);
      cursor: pointer;
      font: inherit;
    }

    button:focus-visible {
      outline: 1px solid var(--accent);
      outline-offset: -1px;
    }

    button:hover {
      background: var(--button-hover);
      color: var(--button-text);
    }

    .status {
      min-width: 72px;
      padding: 0 6px;
      text-align: right;
      white-space: nowrap;
    }

    textarea {
      width: 100%;
      height: 100%;
      padding: 24px;
      resize: none;
      border: 0;
      outline: 0;
      background: var(--surface);
      color: var(--text);
      font-family: var(--vscode-editor-font-family);
      font-size: var(--vscode-editor-font-size);
      line-height: 1.55;
    }

    textarea:focus {
      outline: 0;
    }
  </style>
</head>
<body>
  <div class="shell">
    <header aria-label="Scratch actions">
      <div class="actions">
        <button id="choose" title="Open another scratch" aria-label="Open another scratch">...</button>
        <button id="new" title="Create a new scratch" aria-label="Create a new scratch">+</button>
        <div class="status" id="status">Loading</div>
      </div>
    </header>
    <textarea id="scratch" spellcheck="true" aria-label="Global scratch"></textarea>
  </div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const scratch = document.getElementById('scratch');
    const status = document.getElementById('status');
    const choose = document.getElementById('choose');
    const create = document.getElementById('new');

    window.addEventListener('message', (event) => {
      const message = event.data;

      if (message.type === 'hydrate') {
        scratch.value = message.value || '';
        status.textContent = 'Saved';
        scratch.focus();
      }

      if (message.type === 'saved') {
        status.textContent = 'Saved ' + message.savedAt;
      }
    });

    scratch.addEventListener('input', () => {
      status.textContent = 'Saving';
      vscode.postMessage({ type: 'save', value: scratch.value });
    });

    choose.addEventListener('click', () => {
      vscode.postMessage({ type: 'choose' });
    });

    create.addEventListener('click', () => {
      vscode.postMessage({ type: 'new' });
    });

    vscode.postMessage({ type: 'ready' });
  </script>
</body>
</html>`;
}

function getNonce() {
  const possible = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let text = '';

  for (let i = 0; i < 32; i += 1) {
    text += possible.charAt(Math.floor(Math.random() * possible.length));
  }

  return text;
}

module.exports = {
  activate,
  deactivate
};
