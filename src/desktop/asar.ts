// SPDX-License-Identifier: GPL-3.0-or-later
// Just enough of the asar format for a two-file stub and reading package.json.

interface Entry {
    size?: number;
    offset?: string;
    files?: Record<string, Entry>;
}

export function writeAsar(contents: Record<string, string>): Buffer {
    const root: Entry = { files: {} };
    const bodies: Buffer[] = [];
    let offset = 0;
    for (const [path, text] of Object.entries(contents)) {
        const parts = path.split("/");
        const name = parts.pop()!;
        let dir = root;
        for (const part of parts) dir = dir.files![part] ??= { files: {} };
        const body = Buffer.from(text);
        dir.files![name] = { size: body.length, offset: String(offset) };
        offset += body.length;
        bodies.push(body);
    }

    // Two Chromium pickles: the header's size, then the header string padded to 4 bytes.
    const json = Buffer.from(JSON.stringify(root));
    const padded = Math.ceil(json.length / 4) * 4;
    const head = Buffer.alloc(16 + padded);
    head.writeUInt32LE(4, 0);
    head.writeUInt32LE(8 + padded, 4);
    head.writeUInt32LE(4 + padded, 8);
    head.writeUInt32LE(json.length, 12);
    json.copy(head, 16);
    return Buffer.concat([head, ...bodies]);
}

export function readAsarFile(archive: Buffer, path: string): Buffer {
    let entry: Entry | undefined = JSON.parse(archive.toString("utf8", 16, 16 + archive.readUInt32LE(12)));
    for (const part of path.split("/")) entry = entry?.files?.[part];
    if (entry?.offset === undefined) throw new Error(`${path} is not in the archive`);
    const start = 8 + archive.readUInt32LE(4) + Number(entry.offset);
    return archive.subarray(start, start + entry.size!);
}
