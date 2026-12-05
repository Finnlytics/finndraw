// npm run check:components: checks every component in components/ the way the tests do, and lists
// the figures nobody has confirmed against their source yet (with --unconfirmed).

import { checkComponents } from './component-check';

const report = checkComponents('components');
console.log(`${report.files} components checked.`);
if (process.argv.includes('--unconfirmed')) {
  console.log(`\nNot yet confirmed against their source (${report.unconfirmed.length}):`);
  for (const u of report.unconfirmed) console.log(`  ${u}`);
} else {
  console.log(`${report.unconfirmed.length} figures or sources aren't confirmed yet; add --unconfirmed to list them.`);
}
if (report.problems.length) {
  console.log(`\n${report.problems.length} problems to fix:`);
  for (const p of report.problems) console.log(`  ${p}`);
  process.exit(1);
}
console.log('No problems.');
