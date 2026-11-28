// Fails if anything that looks like a secret or personal data is about to be committed.
// Runs as a git pre-commit hook (scripts/install-hooks.sh), in `npm test`, and on GitHub (CI).
//   node scripts/check-secrets.js           -> scan all tracked files
//   node scripts/check-secrets.js --staged  -> scan only staged files (pre-commit)
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';

const staged = process.argv.includes('--staged');
const files = execFileSync('git', staged
  ? ['diff', '--cached', '--name-only', '--diff-filter=ACM']
  : ['ls-files'], { encoding: 'utf8' }).split('\n').filter(Boolean);

const FORBIDDEN_FILES = [/^\.env$/, /^\.env\.(?!example$)/, /^data\//, /\.local\.yaml$/, /\.(pem|key)$/,
  /credentials.*\.json$/, /client_secret.*\.json$/, /^token.*\.json$/];

const PATTERNS = [
  ['Anthropic key', /sk-ant-[A-Za-z0-9_-]{20,}/],
  ['OpenAI-style key', /\bsk-[A-Za-z0-9]{32,}/],
  ['Google API key', /AIza[0-9A-Za-z_-]{35}/],
  ['Groq key', /gsk_[A-Za-z0-9]{40,}/],
  ['OpenRouter key', /sk-or-v1-[a-f0-9]{40,}/],
  ['GitHub token', /\b(gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{50,})/],
  ['Google OAuth secret', /GOCSPX-[A-Za-z0-9_-]{20,}/],
  ['Private key', /-----BEGIN [A-Z ]*PRIVATE KEY-----/],
  ['Slack/Telegram token', /\b(xox[abpr]-[A-Za-z0-9-]{10,}|\d{8,10}:AA[A-Za-z0-9_-]{33})/],
  ['Password assignment', /^[ \t]*[A-Z_]*PASSWORD[ \t]*=[ \t]*(?!change-me[ \t]*$)[^\s#]+/m],
  ['Key assignment', /^\s*[A-Z_]*(API_KEY|SECRET|TOKEN)[ \t]*=[ \t]*[^\s#]+/m],
  ['Email address', /[A-Za-z0-9._%+-]+@(?!example\.com|anthropic\.com)[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
];
const SKIP = [/^package-lock\.json$/, /^scripts\/check-secrets\.js$/];

let problems = 0;
for (const f of files) {
  if (FORBIDDEN_FILES.some((re) => re.test(f))) { console.error(`✗ ${f}: this file must never be committed`); problems++; continue; }
  if (SKIP.some((re) => re.test(f)) || !fs.existsSync(f)) continue;
  const text = staged ? execFileSync('git', ['show', `:${f}`], { encoding: 'utf8', maxBuffer: 1 << 26 }) : fs.readFileSync(f, 'utf8');
  if (text.includes('\u0000')) continue; // binary
  for (const [name, re] of PATTERNS) {
    const m = text.match(re);
    if (m) {
      const line = text.slice(0, m.index).split('\n').length;
      console.error(`✗ ${f}:${line}: looks like a ${name}`); problems++;
    }
  }
}
if (problems) {
  console.error(`\n${problems} problem(s). Move secrets to .env and personal details to config/*.local.yaml (both gitignored).`);
  process.exit(1);
}
console.log(`✓ No secrets found in ${files.length} ${staged ? 'staged' : 'tracked'} file(s).`);
