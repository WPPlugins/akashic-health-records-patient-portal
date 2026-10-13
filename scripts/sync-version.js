import { existsSync, readFileSync, writeFileSync } from 'fs';

const readme = existsSync('README.txt') ? 'README.txt' : 'readme.txt';
const fullVersion = readFileSync(readme, 'utf8').match(/^Stable tag:\s*(\S+)/m)?.[1];
if (!fullVersion || !/^\d+(?:\.\d+)*$/.test(fullVersion)) {
    throw new Error('Set a numeric Stable tag in README.txt before packaging.');
}

const phpFile = 'akashic-health-records-patient-portal.php';
let content = readFileSync(phpFile, 'utf8');

content = content.replace(/(\* Version:\s*)[\d.\w-]+/, `$1${fullVersion}`);
content = content.replace(/(define\('AKASHERE_VERSION',\s*')[\d.\w-.]+(')/, `$1${fullVersion}$2`);

writeFileSync(phpFile, content);
console.log(`Version synced to ${fullVersion}`);
