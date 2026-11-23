// Runs a command with AKASHIC_STACK set. Windows and POSIX shells spell an inline variable differently,
// so a package script cannot set it portably itself.
import { spawnSync } from 'node:child_process';

const [stack, ...command] = process.argv.slice(2);
if (!/^[a-z]+$/.test(stack ?? '') || command.length === 0) {
    console.error('Usage: node scripts/with-stack.mjs <stack> <command...>');
    process.exit(2);
}
const result = spawnSync(command.join(' '), { stdio: 'inherit', shell: true, env: { ...process.env, AKASHIC_STACK: stack } });
process.exit(result.status ?? 1);
