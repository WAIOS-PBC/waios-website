#!/usr/bin/env node
// Give a client access to the wellbeing assessment at waios.com/individual-assessment.
//
//   node tools/assessment/add-participant.mjs "Client Name" "ACCESS-CODE"
//
// Saves tools/assessment/private/<code-hash>.json (never committed) and prints
// the one command that uploads it. Only a hash of the code is stored.
// Running it again for an existing code would wipe that client's saved results,
// so the printed command is for new clients only.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [name, code, email] = process.argv.slice(2);
if (!name || !code) {
  console.error('Usage: node tools/assessment/add-participant.mjs "Client Name" "ACCESS-CODE" [email]');
  process.exit(1);
}
const normalized = code.toUpperCase().replace(/[\s-]+/g, '');
if (normalized.length < 10) { console.error('Use a code of at least 10 letters or numbers, like "CEDAR-5193-HARBOR".'); process.exit(1); }

const id = crypto.createHash('sha256').update(normalized).digest('hex');
const dir = path.join(path.dirname(new URL(import.meta.url).pathname), 'private');
fs.mkdirSync(dir, { recursive: true });
const out = path.join(dir, `${id}.json`);
const entry = { name, active: true, created: new Date().toISOString(), attempts: [] };
if (email) entry.email = email;
fs.writeFileSync(out, JSON.stringify(entry, null, 2));

console.log(`\nReady for ${name}.\n\nCheck the code is not already in use (this should print "Value not found"):`);
console.log(`  npx wrangler kv key get --binding=CLIENTS --remote assess:${id}`);
console.log(`\nThen upload:`);
console.log(`  npx wrangler kv key put --binding=CLIENTS --remote assess:${id} --path="${out}"`);
console.log(`\nSend them: https://waios.com/individual-assessment  (invitation code: ${code}; they create their own password the first time)\n`);
