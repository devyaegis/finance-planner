// Load the web app's planning engine so the bot and the app agree on every number.
const path = require('path');

const root = path.join(__dirname, '..', '..', 'js');
for (const f of ['rules', 'tax', 'planner', 'projection', 'spend', 'goals', 'strategy', 'invest', 'payslip', 'statement', 'roadmap', 'data', 'calc']) require(path.join(root, `${f}.js`));

module.exports = globalThis.FP;
