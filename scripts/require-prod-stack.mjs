// A release zip talks to prod only: its PHP asks publishing authority of the stack the build wrote here.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const file = join(process.argv[2] ?? process.cwd(), 'build', 'akashic-stack.php');
let stack;
try {
    stack = /^<\?php return '([a-z]*)';\r?\n?$/.exec(readFileSync(file, 'utf8'))?.[1];
} catch {
    stack = undefined;
}
if (stack !== 'prod') {
    console.error(`REFUSING: ${file} names the stack ${JSON.stringify(stack ?? null)}, not "prod". No zip is made.`);
    process.exit(1);
}
