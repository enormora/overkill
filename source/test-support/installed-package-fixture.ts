import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';

async function writePackage(
    directory: string,
    manifest: Readonly<Record<string, unknown>>,
    types: string
): Promise<void> {
    await mkdir(directory, { recursive: true });
    await writeFile(path.join(directory, 'package.json'), JSON.stringify({ types: 'index.d.ts', ...manifest }));
    await writeFile(path.join(directory, 'index.d.ts'), types);
}

export async function installLinkedPackage(directory: string, tsconfig: string): Promise<string> {
    const store = path.join(directory, 'store/node_modules');
    const root = path.join(directory, 'app');
    await writePackage(
        path.join(store, 'typed-package'),
        { name: 'typed-package', dependencies: { 'typed-dependency': '1.0.0' } },
        "export { value } from 'typed-dependency';"
    );
    await writePackage(
        path.join(store, 'typed-dependency'),
        { name: 'typed-dependency' },
        'export declare const value: bigint;'
    );
    await mkdir(path.join(root, 'node_modules'), { recursive: true });
    await symlink(path.join(store, 'typed-package'), path.join(root, 'node_modules/typed-package'));
    await writeFile(path.join(root, 'tsconfig.json'), tsconfig);
    return root;
}
