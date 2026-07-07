# Cursor Global Scratches

A small Cursor/VS Code extension inspired by IntelliJ Scratches.

Scratches are named notes stored in the extension's global storage folder, outside your workspace. They open in a webview instead of as normal editor files, so they are not part of the project tree and are less likely to be read as code context by AI features.

![Scratches sidebar and webview in Cursor](media/screenshot.png)

## Use

1. Install the extension locally.
2. Run `Scratches: Open Scratch` from the command palette.
3. Choose an existing scratch or create the first one.
4. Type notes. Changes auto-save.

Scratches also appear in the Explorer sidebar under **Scratches**. Selecting one opens it in the extension webview; the backing files are not added to the workspace tree.

Run `Scratches: New Scratch` to create another named scratch.

Run `Scratches: Reveal Storage Location` to copy the backing file path.

## Development

```sh
npm run lint
```

To package a local VSIX:

```sh
npm run package
```

Then install the generated `.vsix` in Cursor.

## Privacy Notes

This extension avoids placing notes in any workspace folder. The Explorer sidebar view lists scratch names only, and scratch contents open in a custom webview instead of normal editor files. Cursor AI may still be able to inspect visible UI or active editor context depending on product behavior and settings, so do not treat this as a security boundary. For stronger separation, avoid opening the backing file directly and disable broad editor-context sharing in Cursor settings where available.
