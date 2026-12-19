/* UI layer: renders views from state, binds inputs, draws charts. */
(function (FP) {
  'use strict';

  const S = { state: FP.load(), tab: 'overview', charts: {}, ctx: null, timer: null };
  const app = document.getElementById('app');

  /* ---------- helpers ---------- */
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const J = () => FP.jur(S.state.profile);
  const sym = () => FP.RULES[J()].symbol;
  const m = (x, d = 0) => FP.money(x, J(), d);
  // Only web links are shown as links (never javascript: or data:).
  const safeUrl = u => (/^https?:\/\//i.test(String(u || '')) ? String(u) : '#');
  const shopOf = u => { try { const h = new URL(u).hostname.replace(/^www\.|^m\./, ''); return [[/lazada/, 'Lazada'], [/shopee|shp\.ee/, 'Shopee'], [/tiktok/, 'TikTok Shop'], [/facebook|fb\.(com|me)/, 'Facebook Marketplace'], [/datablitz/, 'DataBlitz'], [/carousell/, 'Carousell']].find(([re]) => re.test(h))?.[1] || h; } catch (_) { return null; } };
  const pm = x => m(x / 12);
  const pct = FP.pct;
  const sum = a => a.reduce((x, y) => x + y, 0);
  const get = path => path.split('.').reduce((o, k) => (o == null ? o : o[k]), S.state);
  const set = (path, v) => {
    const keys = path.split('.');
    const last = keys.pop();
    const obj = keys.reduce((o, k) => o[k], S.state);
    obj[last] = v;
  };
  const cssVar = name => getComputedStyle(document.documentElement).getPropertyValue(name).trim();

  function toast(msg) {
    const t = document.createElement('div');
    t.className = 'toast';
    t.setAttribute('role', 'status');
    t.textContent = msg;
    document.body.appendChild(t);
    setTimeout(() => t.remove(), 2200);
  }

  /* ---------- form fields ---------- */
  let fid = 0;
  function numField(path, label, o = {}) {
    const id = `f${fid++}`;
    const raw = get(path) == null ? 0 : get(path);
    const v = (!+raw && o.blankZero) ? '' : o.pct ? +(((+raw || 0) * 100).toFixed(2)) : o.monthly ? +((+raw || 0) / 12).toFixed(2) : raw;
    return `<div class="field"><label for="${id}">${label}</label>
      <div class="affix">${o.prefix ? `<span>${o.prefix}</span>` : ''}<input id="${id}" class="num" type="number" inputmode="decimal"
      step="${o.step || 'any'}" min="${o.min != null ? o.min : 0}" ${o.max != null ? `max="${o.max}"` : ''} data-path="${path}" data-kind="${o.pct ? 'pct' : o.monthly ? 'm12' : 'num'}"
      value="${v}" ${o.placeholder ? `placeholder="${esc(o.placeholder)}"` : ''}>${o.suffix ? `<span>${o.suffix}</span>` : ''}</div>
      ${o.hint ? `<span class="hint">${o.hint}</span>` : ''}</div>`;
  }
  function selectField(path, label, options, hint) {
    const id = `f${fid++}`;
    const v = get(path);
    return `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-path="${path}" data-kind="text">
      ${options.map(([val, l]) => `<option value="${val}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}
      </select>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  }
  function checkField(path, label) {
    const id = `f${fid++}`;
    return `<div class="field check"><input id="${id}" type="checkbox" data-path="${path}" data-kind="bool" ${get(path) ? 'checked' : ''}><label for="${id}">${label}</label></div>`;
  }
  function sliderField(path, label, min, max, step, fmt, hint) {
    const id = `f${fid++}`;
    const v = +get(path) || 0;
    return `<div class="field"><label for="${id}">${label}</label>
      <div class="slider-row"><input id="${id}" type="range" min="${min}" max="${max}" step="${step}" value="${v}" data-path="${path}" data-kind="num" data-fmt="${fmt}">
      <output for="${id}">${fmtSlider(v, fmt)}</output></div>${hint ? `<span class="hint">${hint}</span>` : ''}</div>`;
  }
  const fmtSlider = (v, fmt) => (fmt === 'pct' ? `${Math.round(v * 100)}%` : fmt === 'months' ? `${v} mo` : String(v));
  function textField(path, label, o = {}) {
    const id = `f${fid++}`;
    return `<div class="field"><label for="${id}">${label}</label><input id="${id}" type="text" maxlength="24" data-path="${path}" data-kind="text" ${o.full ? 'data-full="1"' : ''} value="${esc(get(path))}">${o.hint ? `<span class="hint">${o.hint}</span>` : ''}</div>`;
  }
  const couple = () => !!(S.state.household && S.state.household.couple);
  const N = i => FP.person(S.state).names[i];
  const OWNERS = () => [['joint', 'Shared'], ['a', N(0)], ['b', N(1)]];
  const slot = (name, cls = '', tag = 'div') => `<${tag} data-slot="${name}" class="${cls}"></${tag}>`;

  /* ---------- computation ---------- */
  // Future tab: the household, or one partner's own share of it.
  const fWho = () => (S.tab === 'future' && couple() && (S.futureWho === 'a' || S.futureWho === 'b') ? S.futureWho : null);
  const fc = () => couple() && !fWho();
  function compute() {
    const who = fWho();
    const st = who ? FP.personalState(S.state, who) : S.state;
    const plan = FP.buildPlan(st);
    const cur = FP.currentPath(st);
    const scP = FP.scenarioFromPlan(st, plan);
    const scC = FP.scenarioFromCurrent(st, cur);
    const prP = FP.project(st, scP);
    const prC = FP.project(st, scC);
    const needMc = S.tab === 'overview' || S.tab === 'future';
    const mcP = needMc ? FP.monteCarlo(st, scP, 300) : null;
    const mcC = needMc ? FP.monteCarlo(st, scC, 300) : null;
    const checks = FP.healthChecks(st, plan, cur);
    if (mcP) {
      checks.push({
        label: 'Retirement odds (plan)', value: pct(mcP.successRate, 0),
        status: mcP.successRate >= 0.85 ? 'good' : mcP.successRate >= 0.7 ? 'warning' : 'critical',
        detail: `Chance savings last to ${st.profile.lifeExpectancy} across ${mcP.runs} market paths`
      });
    }
    if (S.tab === 'roadmap') ensureEvents();
    const rm = S.tab === 'roadmap' ? FP.roadmap(S.state) : null;
    S.ctx = { plan, cur, scP, scC, prP, prC, mcP, mcC, checks, rm };
    return S.ctx;
  }

  const allocSum = plan => sum(plan.allocs.map(a => a.amount));
  const planInvested = plan => plan.taxPlan.voluntaryTotal + allocSum(plan);
  const statusLabel = { good: 'On track', warning: 'Watch', serious: 'Act soon', critical: 'Fix first' };

  /* ---------- views ---------- */
  const V = {};

  // Blank sheet: three steps to a plan, instead of figures computed from zeros.
  function setupSteps(ctx) {
    const st = S.state;
    const steps = [
      [ctx.cur.tax.takeHome > 0, 'Add your pay', couple() ? 'Both names and monthly salaries. Tax, SSS, PhilHealth and Pag-IBIG are worked out for you.' : 'Your monthly salary. Tax, SSS, PhilHealth and Pag-IBIG are worked out for you.', '#income', 'Income & tax'],
      [(st.expenses || []).some(e => +e.monthly > 0), 'List what you spend', 'Rent, bills, groceries, family support. Mark what you would never cut.', '#budget', 'Budget'],
      [(st.accounts || []).length > 0, 'Add what you have', 'Savings, e-wallets, investments and any debt, so the plan knows where you start.', '#accounts', 'Accounts']
    ];
    const next = steps.findIndex(s => !s[0]);
    return { done: next === -1, html: `<ol class="setup-steps">${steps.map(([ok, title, detail, href, page], i) => `<li class="${ok ? 'ok' : ''}">
      <span class="step-n" aria-hidden="true">${ok ? '✓' : i + 1}</span><h3>${title}${ok ? '<span class="sr-only"> (done)</span>' : ''}</h3><p>${detail}</p>
      <a class="btn${i === next ? ' primary' : ''}" href="${href}">${ok ? `Edit ${page}` : `Open ${page}`}</a></li>`).join('')}</ol>` };
  }

  V.overview = {
    render(ctx) {
      const ex = S.state.isExample;
      const setup = setupSteps(ctx);
      if (!ex && !(ctx.cur.tax.takeHome > 0)) {
        return `<div class="page-head"><span class="eyebrow">${esc(FP.RULES[J()].taxYearLabel)}</span><h1>Three steps to your plan</h1>
            <p>Surplus works out where your pay goes, then sends what's spare to the most useful place first, without touching the life you ${couple() ? 'share' : 'have'}. It takes about ten minutes. Everything stays in this browser.</p></div>
          ${setup.html}
          <div class="banner"><p>Want to look around first? Load example numbers and switch back to a blank sheet any time.</p>
            <div class="actions"><button data-action="load-ph">Couple example</button><button data-action="load-ph-single">Single example</button></div></div>`;
      }
      return `
        ${ex ? `<div class="banner"><p><strong>These are example numbers for a couple, Alex and Sam, in Metro Manila.</strong> Replace them in Income &amp; tax, Budget and Accounts, or start from a blank sheet. Planning alone? Untick \"Plan as a couple\" on Income &amp; tax.</p>
          <div class="actions"><button data-action="blank" class="primary">Start blank</button><button data-action="load-ph">Couple example</button><button data-action="load-ph-single">Single example</button></div></div>` : ''}
        ${!ex && !setup.done ? `<section class="stack" aria-label="Finish setting up"><h2>Finish setting up</h2>${setup.html}</section>` : ''}
        ${slot('hero', 'hero', 'section')}
        ${slot('kpis', 'kpis')}
        <div class="card"><div class="card-head"><h2>Where your pay goes each year</h2><p>Today versus with the plan</p></div>
          <div class="chart-box short"><canvas id="ch-flow" aria-label="Stacked bars of yearly income split into tax, spending and saving"></canvas></div>
          ${slot('flowTable', 'table-wrap')}</div>
        ${couple() ? `<div class="card"><div class="card-head"><h2>Who pays what each month</h2><a href="#plan">Change the split</a></div>${slot('who', 'table-wrap')}</div>` : ''}
        ${(S.state.goals || []).length ? `<div class="card"><div class="card-head"><h2>Goals</h2><a href="#goals">All goals</a></div>${slot('goals')}</div>` : ''}
        <div class="grid g2">
          <div class="card"><div class="card-head"><h2>Your next moves</h2><a href="#plan">Full plan</a></div>${slot('moves')}</div>
          <div class="card"><div class="card-head"><h2>Health check</h2></div>${slot('checks')}</div>
        </div>
        ${slot('deadline')}`;
    },
    slots: {
      hero({ plan }) {
        const s = S.state.settings;
        if (plan.deficit > 0) {
          return `<span class="eyebrow">${esc(FP.RULES[J()].taxYearLabel)}</span>
            <h1>Your spending runs <span class="hl">${pm(plan.deficit)}</span> a month ahead of take-home pay</h1>
            <p>The plan can't add savings until the budget balances. Move some lifestyle items to Flexible, raise the trim on the Plan page, or review essentials on the Budget page.</p>`;
        }
        const inv = planInvested(plan);
        const parts = [`essentials and protected lifestyle spending stay exactly as they are`];
        if (plan.spend.trimmed > 0) parts.push(`flexible spending trims by ${Math.round(s.flexTrimPct * 100)}% (${pm(plan.spend.trimmed)} a month)`);
        if (plan.buffer > 0) parts.push(`${pm(plan.buffer)} a month stays unassigned as guilt-free money`);
        const tax = plan.taxSaved > 1 ? ` The tax relief alone is worth <strong>${m(plan.taxSaved)}</strong> a year.` : '';
        return `<span class="eyebrow">${esc(FP.RULES[J()].taxYearLabel)}</span>
          <h1>Put <span class="hl">${pm(inv)}</span> a month to work and keep the life you ${couple() ? 'share' : 'have'}</h1>
          <p>In this plan ${parts.join(', ')}.${tax}</p>`;
      },
      who({ plan }) { return whoTable(plan, false); },
      goals({ plan }) {
        const gs = FP.goalsSummary(S.state, plan, todayISO());
        const ownerOf = g => { const x = S.state.goals.find(y => y.id === g.id) || {}; return couple() ? (x.owner === 'a' ? N(0) : x.owner === 'b' ? N(1) : 'Shared') : ''; };
        return `<ul class="meters">${gs.goals.slice(0, 6).map(g => `<li><div class="meter-head"><span>${esc(g.name)}${ownerOf(g) ? ` <span class="owner-tag">${esc(ownerOf(g))}</span>` : ''} <span class="chip ${g.status}">${g.done ? 'Reached' : g.onTrack ? 'On track' : 'Behind'}</span></span>
          <span class="num">${m(g.saved)} <span class="muted">/ ${m(g.target)}</span></span></div>
          <div class="meter ${g.status}"><span style="width:${Math.round(g.pct * 100)}%"></span></div></li>`).join('')}</ul>`;
      },
      kpis({ plan, cur, mcP, mcC }) {
        const b = plan.balances;
        const tile = (label, value, sub) => `<div class="kpi"><span class="label">${label}</span><span class="value">${value}</span><span class="sub">${sub}</span></div>`;
        const taxDelta = cur.tax.totalTax - plan.taxPlan.totalTax;
        return [
          tile('Net worth', m(b.netWorth), `${m(b.assets)} assets, ${m(b.debt)} debt`),
          tile(couple() ? 'Combined take-home' : 'Take-home per month', pm(cur.tax.takeHome), couple() ? `${esc(N(0))} ${pm(cur.tax.members[0].takeHome)} · ${esc(N(1))} ${pm(cur.tax.members[1].takeHome)}` : J() === 'SG' ? 'After tax and your CPF share' : J() === 'PH' ? 'After tax, SSS, PhilHealth, Pag-IBIG' : 'After income tax and FICA'),
          tile('Tax this year', m(cur.tax.totalTax), taxDelta > 1 ? `<span class="delta-good">${m(plan.taxPlan.totalTax)} with plan (−${m(taxDelta)})</span>` : `Effective rate ${pct(cur.tax.effective)}`),
          tile('Savings rate', pct(plan.savingsRate, 0), `Plan; today ${pct(cur.savingsRate, 0)} if unspent cash is kept`),
          tile('Retirement odds', mcP ? pct(mcP.successRate, 0) : '–', mcC ? `Current path ${pct(mcC.successRate, 0)}` : '')
        ].join('');
      },
      flowTable({ plan, cur }) {
        const rows = flowRows(plan, cur);
        return `<table><thead><tr><th>Per year</th>${rows.labels.map(l => `<th class="n">${l}</th>`).join('')}</tr></thead>
          <tbody>${rows.series.map(s => `<tr><td><span class="legend"><span><i style="background:var(${s.color})"></i>${s.name}</span></span></td>${s.data.map(v => `<td class="n">${m(v)}</td>`).join('')}</tr>`).join('')}</tbody></table>`;
      },
      moves({ plan }) {
        const steps = plan.steps.filter(s => !s.skipped && s.amount > 0);
        if (!steps.length) return `<p class="muted">No moves yet. Add your income and budget to get a plan.</p>`;
        return `<ol class="moves">${steps.slice(0, 6).map(s => `<li><strong>${esc(s.title)}</strong><span class="amt">${m(s.perMonth != null ? s.perMonth : s.amount / 12)}/mo</span>
          <span class="note">${s.taxSaved > 1 ? `Saves ${m(s.taxSaved)} tax. ` : ''}${s.kind === 'cash' && s.target - s.amount >= 50 ? `${m(s.target - s.amount)} still to go after this year.` : ''}</span></li>`).join('')}</ol>`;
      },
      checks({ checks }) {
        return `<ul class="checks">${checks.map(c => `<li><span class="what">${esc(c.label)}</span><span class="detail">${esc(c.detail)}</span>
          <span class="val">${esc(c.value)}<span class="chip ${c.status}">${statusLabel[c.status]}</span></span></li>`).join('')}</ul>`;
      },
      deadline({ plan }) {
        const total = plan.taxPlan.voluntaryTotal;
        if (total <= 0) return '';
        const d = FP.daysUntilDeadline(J());
        return `<div class="callout"><span class="big">${d.days} days</span><p>until ${d.label}, the cut-off for ${esc(d.what)}. The plan puts <strong>${m(total)}</strong> into tax-advantaged accounts this year.</p></div>`;
      }
    },
    charts({ plan, cur }) {
      const rows = flowRows(plan, cur);
      drawChart('ch-flow', {
        type: 'bar',
        data: { labels: rows.labels, datasets: rows.series.map(s => ({ label: s.name, data: s.data, backgroundColor: cssVar(s.color), borderColor: cssVar('--surface'), borderWidth: 2, borderSkipped: false, barThickness: 26 })) },
        options: {
          indexAxis: 'y',
          scales: {
            x: { stacked: true, ticks: { callback: v => compact(v) }, grid: { color: cssVar('--grid') }, border: { display: false } },
            y: { stacked: true, grid: { display: false }, border: { display: false } }
          },
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10, useBorderRadius: true, borderRadius: 3 } },
            tooltip: { callbacks: { label: c => `${c.dataset.label}: ${m(c.raw)} (${pm(c.raw)}/mo)` } } }
        }
      });
    }
  };

  function flowRows(plan, cur) {
    const sp = cur.spend;
    const series = [
      { name: J() === 'PH' ? 'Tax and PhilHealth' : 'Tax', color: '--s6', data: [cur.tax.totalTax + (cur.tax.otherPayroll || 0), plan.taxPlan.totalTax + (plan.taxPlan.otherPayroll || 0)] },
      { name: 'Essentials', color: '--s2', data: [sp.essential, sp.essential] },
      { name: 'Lifestyle', color: '--s3', data: [sp.lifestyle, sp.lifestyle] },
      { name: 'Flexible', color: '--s7', data: [sp.flexible, sp.flexible - plan.spend.trimmed] },
      { name: J() === 'SG' ? 'Saving, investing, CPF' : J() === 'PH' ? 'Saving, investing, SSS, Pag-IBIG' : 'Saving and investing', color: '--s1', data: [
        cur.tax.mandatorySavings + cur.tax.voluntaryTotal + cur.investing + cur.debtPaydown,
        plan.taxPlan.mandatorySavings + planInvested(plan)] },
      { name: 'Left over', color: '--s4', data: [Math.max(0, cur.leftover), plan.buffer] }
    ];
    return { labels: ['Today', 'With plan'], series };
  }

  // Paydays: any first day, plus an optional second (shared with the Discord bot's /paydays).
  function paydayPickers() {
    const [a, b] = FP.paydayList((S.state.settings || {}).paydays);
    const day = d => [String(d), d === 31 ? 'Last day of the month' : `${FP.paydayLabel(d)} of the month`];
    const days = Array.from({ length: 31 }, (_, i) => day(i + 1));
    const opt = (list, v) => list.map(([val, l]) => `<option value="${val}" ${String(v) === val ? 'selected' : ''}>${l}</option>`).join('');
    return `<div class="field"><label for="pd-1">First payday</label><select id="pd-1" data-payday="1">${opt(days, a)}</select></div>
      <div class="field"><label for="pd-2">Second payday</label><select id="pd-2" data-payday="2">${opt([['0', 'None (paid once a month)']].concat(days), b || 0)}</select>
      <span class="hint">Also settable in Discord with <code>/paydays</code>. Short months use their last day.</span></div>`;
  }

  V.income = {
    render() {
      const j = J();
      const two = couple();
      const types = Object.entries(FP.RULES.PH.memberTypes);
      const work = pre => selectField(`${pre}.residency`, 'Work type', types.map(([k, l]) => [k, l]).concat(get(`${pre}.residency`) === 'local' ? [['local', 'Employee']] : [])) +
        checkField(`${pre}.minimumWage`, 'Minimum wage earner (basic pay is tax-exempt)');
      const incomeFields = (pre, incPre) => [
        numField(`${incPre}.salary`, 'Monthly basic salary', { prefix: sym(), step: 'any', monthly: true, hint: 'Before deductions' }),
        numField(`${incPre}.nonTaxableMonthly`, 'Non-taxable allowances per month', { prefix: sym(), step: 'any', hint: 'De minimis: rice, clothing, laundry, medical allowances within BIR limits' }),
        numField(`${incPre}.bonus`, '13th month pay and bonuses per year', { prefix: sym(), step: 'any', hint: 'The first ₱90,000 is tax-free' }),
        numField(`${incPre}.otherIncome`, 'Other taxable income per year', { prefix: sym(), step: 'any', hint: 'Taxable allowances' }),
        numField(`${incPre}.freelanceGross`, 'Freelance income per month (gross)', { prefix: sym(), step: 'any', monthly: true, hint: 'Average of what clients pay you' }),
        numField(`${incPre}.freelanceExpenses`, 'Freelance expenses per month', { prefix: sym(), step: 'any', monthly: true, hint: 'Optional. Used if more than the 40% standard deduction' }),
        selectField(`${incPre}.freelanceMethod`, 'Freelance tax method', [['auto', 'Cheaper of 8% or graduated'], ['eight', '8% flat rate'], ['graduated', 'Graduated + 3% percentage tax']], 'You elect it on your first quarterly return (1701Q) each year')
      ].join('');
      const personCard = (i, pre, incPre) => `<div class="card"><h2>${esc(two ? N(i) : 'Your pay')}</h2><div class="form">
          ${two ? textField(`household.names.${i}`, 'Name', { full: true }) : ''}
          ${numField(`${pre}.age`, 'Age', { step: 1, max: 100 })}
          ${work(pre)}
          ${incomeFields(pre, incPre)}</div></div>`;
      return `
        <div class="page-head"><span class="eyebrow">${esc(FP.RULES[j].taxYearLabel)}</span><h1>Income &amp; tax</h1>
          <p>${two ? 'Both of your payslips' : 'Your payslip'}: income tax under the TRAIN law, and SSS, PhilHealth and Pag-IBIG from the 2026 contribution tables. Withholding follows the BIR method: tax for the year, divided by 12.</p></div>
        <div class="grid g-side">
          <div class="stack">
            <div class="card"><h2>${two ? 'Your household' : 'About you'}</h2><div class="form">
              ${checkField('household.couple', 'Plan as a couple')}
              ${paydayPickers()}</div>
              ${two ? '<p class="small muted">Each of you is taxed separately, with your own ₱250,000 tax-free band, ₱90,000 bonus exemption and contributions.</p>' : ''}</div>
            ${two ? personCard(0, 'profile', 'income') + personCard(1, 'partner', 'partner') : personCard(0, 'profile', 'income')}
          </div>
          <div class="stack">
            ${slot('actualPay')}
            <div class="card"><div class="card-head"><h2>Payslip</h2>
              <div class="seg" role="radiogroup" aria-label="Pay period">${[['monthly', 'Monthly'], ['semi', 'Semi-monthly']].map(([v, l]) => `<label><input type="radio" name="pay-period" value="${v}" ${(S.period || (String((S.state.settings || {}).paydays || '30').includes(',') ? 'semi' : 'monthly')) === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div></div>
              ${slot('payslip', 'table-wrap')}</div>
            ${slot('freelance')}
            <div class="card"><div class="card-head"><h2>Tax for the year${two ? ', household' : ''}</h2><p>Today versus with the plan</p></div>${slot('taxTable', 'table-wrap')}</div>
            ${two ? `<div class="card"><div class="card-head"><h2>Each of you, with the plan</h2><p>Per year</p></div>${slot('byPartner', 'table-wrap')}</div>` : ''}
            <div class="card"><div class="card-head"><h2>Employer contributions</h2><p>Paid on top of your salary</p></div>${slot('gov', 'table-wrap')}</div>
            <div class="card"><div class="card-head"><h2>What ₱1 of saving really costs you</h2><p>At your current tax rate</p></div>${slot('cost', 'table-wrap')}</div>
          </div>
        </div>`;
    },
    slots: {
      actualPay() {
        const s = S.state;
        const all = s.payslips || [];
        if (!all.length) {
          return `<div class="card"><div class="card-head"><h2>Actual pay</h2><p>From your payslips</p></div>
            <p class="small muted">Post a payslip (PDF or photo) in the Discord channel, use <code>/payslip</code>, or drop it into the <code>Payslips</code> folder next to your data. What was really paid then shows here against the figures on this page.</p></div>`;
        }
        const whos = couple() ? ['a', 'b'] : ['a'];
        const short = mo => new Date(`${mo}-15T12:00:00`).toLocaleDateString('en', { month: 'short', year: 'numeric' });
        const body = whos.map(w => {
          const mine = all.filter(p => p.who === w);
          const name = N(w === 'b' ? 1 : 0);
          if (!mine.length) return couple() ? `<h3>${esc(name)}</h3><p class="small muted">No payslips yet.</p>` : '';
          const months = [...new Set(mine.map(p => (p.payDate || '').slice(0, 7)).filter(Boolean))].sort().slice(-4).reverse();
          const rows = months.map(mo => {
            const r = FP.payslipMonth(s, w, mo, { fmt: x => m(x) });
            const diff = r.diff == null ? '<span class="muted">waiting</span>' : Math.abs(r.diff) < 1 ? 'on target' : `<span class="${r.diff < 0 ? 'neg' : 'delta-good'}">${r.diff > 0 ? '+' : '−'}${m(Math.abs(r.diff))}</span>`;
            return `<tr><td>${short(mo)}</td><td class="n">${r.count} of ${r.want}</td><td class="n">${m(r.actual.net)}</td><td class="n">${r.expected ? m(r.expected.net) : '–'}</td><td class="n">${diff}</td></tr>
              ${r.reasons.length ? `<tr class="sub"><td colspan="5" class="small muted">${r.reasons.map(esc).join(' · ')}</td></tr>` : ''}`;
          }).join('');
          const c = FP.salaryCheck(s, w);
          const open = mine.filter(p => !p.confirmed);
          const y = FP.payslipYear(s, w, FP.localParts().date.slice(0, 4));
          return `${couple() ? `<h3>${esc(name)} <span class="small muted">paid ${FP.payCycle(s, w) === 'semi' ? 'twice a month' : 'monthly'}</span></h3>` : `<p class="small muted">Paid ${FP.payCycle(s, w) === 'semi' ? 'twice a month' : 'monthly'}.</p>`}
            <div class="table-wrap"><table><thead><tr><th>Month</th><th class="n">Payslips</th><th class="n">Take-home</th><th class="n">Expected</th><th class="n">Difference</th></tr></thead><tbody>${rows}</tbody></table></div>
            ${c && c.off ? `<div class="callout"><span>The latest payslip shows basic pay of <strong>${m(c.fromSlip)}</strong> a month; this page has <strong>${m(c.inSurplus)}</strong>.</span><button type="button" class="btn" data-action="slip-salary" data-who="${w}">Use ${m(c.fromSlip)}</button></div>` : ''}
            ${open.length ? `<ul class="plain small">${open.map(p => `<li>Not confirmed: ${esc(p.payDate)}, net ${m(p.net || 0, 2)} <button type="button" class="ghost-link" data-action="slip-ok" data-id="${p.id}">Confirm</button> · <button type="button" class="ghost-link" data-action="slip-del" data-id="${p.id}">Delete</button></li>`).join('')}</ul>` : ''}
            ${y.count ? `<p class="small muted">${FP.localParts().date.slice(0, 4)} so far: ${y.count} payslip${y.count === 1 ? '' : 's'}, gross ${m(y.gross)}, tax withheld ${m(y.tax)}, SSS/PhilHealth/Pag-IBIG ${m(y.contributions)}, take-home ${m(y.net)}.</p>` : ''}`;
        }).join('');
        return `<div class="card"><div class="card-head"><h2>Actual pay</h2><p>From your payslips, against this page</p></div>${body}</div>`;
      },
      taxTable({ plan, cur }) {
        const a = cur.tax, b = plan.taxPlan;
        const row = (label, x, y, f = m) => `<tr><td>${label}</td><td class="n">${f(x)}</td><td class="n">${f(y)}</td></tr>`;
        let body;
        if (J() === 'PH') {
          body = row('Gross income', a.gross, b.gross) +
            row('13th month and bonuses, tax-free', a.exemptBonus, b.exemptBonus) +
            row('SSS, PhilHealth, Pag-IBIG', a.mandatoryContrib, b.mandatoryContrib) +
            row('Taxable income', a.taxable, b.taxable) +
            row('Tax before credits', a.taxBefore, b.taxBefore) +
            row('PERA tax credit', -a.peraCredit, -b.peraCredit) +
            row('<strong>Income tax</strong>', a.incomeTax, b.incomeTax) +
            row('Effective rate', a.effective, b.effective, x => pct(x)) +
            row('Top rate on next peso', a.statutoryMarginal, b.statutoryMarginal, x => pct(x)) +
            row('Take-home after tax and contributions', a.takeHome, b.takeHome) +
            row('Employer SSS, PhilHealth, Pag-IBIG', a.employerGov, b.employerGov);
        } else if (J() === 'SG') {
          body = row('Gross income', a.gross, b.gross) +
            row(couple() ? 'Employee CPF (both)' : 'Your CPF contribution', a.cpfEmployee, b.cpfEmployee) +
            row('SRS + CPF top-ups', a.voluntaryTotal, b.voluntaryTotal) +
            row(`Total reliefs${b.reliefCapHit ? ' (capped)' : ''}`, a.reliefs, b.reliefs) +
            row('Chargeable income', a.chargeable, b.chargeable) +
            row('<strong>Income tax</strong>', a.incomeTax, b.incomeTax) +
            row('Effective rate', a.effective, b.effective, x => pct(x)) +
            row('Top rate on next dollar', a.statutoryMarginal, b.statutoryMarginal, x => pct(x)) +
            row('Take-home after tax and CPF', a.takeHome, b.takeHome) +
            row('Employer CPF (on top of pay)', a.cpfEmployer, b.cpfEmployer);
        } else {
          body = row('Gross income', a.gross, b.gross) +
            row('Pre-tax contributions', a.gross - a.agi, b.gross - b.agi) +
            row('Adjusted gross income', a.agi, b.agi) +
            row('Taxable income', a.taxable, b.taxable) +
            row('Federal income tax', a.fed, b.fed) +
            row('State income tax', a.state, b.state) +
            row('Social Security + Medicare', a.fica, b.fica) +
            row('<strong>Total tax</strong>', a.totalTax, b.totalTax) +
            row('Effective rate', a.effective, b.effective, x => pct(x)) +
            row('Federal + state rate on next dollar', a.marginal, b.marginal, x => pct(x)) +
            row('Employer match', a.employerMatch, b.employerMatch);
        }
        return `<table><thead><tr><th></th><th class="n">Today</th><th class="n">Plan</th></tr></thead><tbody>${body}</tbody></table>`;
      },
      cost() {
        const rows = FP.costPerDollar(S.state);
        return `<table><thead><tr><th>Where it goes</th><th class="n">Tax back</th><th class="n">Cost to you</th><th>Catch</th></tr></thead><tbody>
          ${rows.map(r => `<tr><td>${esc(r.label)}</td><td class="n">${m(r.saved, 2)}</td><td class="n">${m(r.cost, 2)}</td><td class="small muted">${esc(r.note)}</td></tr>`).join('')}</tbody></table>`;
      },
      byPartner({ plan }) {
        const t = plan.taxPlan;
        const ms = t.members || [t];
        const c = plan.contribs;
        const j = J();
        const own = (i, base) => +c[base + (i ? '_b' : '')] || 0;
        const vehicles = j === 'SG' ? [['srs', 'SRS'], ['cpfTopUp', 'CPF top-up']] : j === 'PH' ? [['pera', 'PERA']] : [['k401', '401(k)'], ['tradIra', 'Traditional IRA'], ['rothIra', 'Roth IRA'], ['hsa', 'HSA']];
        const row = (label, f, fmt = m) => `<tr><td>${label}</td>${ms.map((x, i) => `<td class="n">${fmt(f(x, i))}</td>`).join('')}</tr>`;
        let body = row('Gross income', x => x.gross);
        if (j === 'SG') body += row('Own CPF contribution', x => x.cpfEmployee) + row('Chargeable income', x => x.chargeable);
        if (j === 'PH') body += row('SSS, PhilHealth, Pag-IBIG', x => x.mandatoryContrib) + row('Taxable income', x => x.taxable);
        if (j === 'US') body += row('Social Security + Medicare', x => x.fica);
        body += row(j === 'US' && t.jointReturn ? 'Share of joint income tax' : 'Income tax', x => x.incomeTax);
        body += row('Top rate on next ' + (j === 'PH' ? 'peso' : 'dollar'), x => (x.statutoryMarginal !== undefined ? x.statutoryMarginal : x.marginal), v => pct(v));
        for (const [k, l] of vehicles) if (ms.some((_, i) => own(i, k) > 0)) body += row(`Into ${l}`, (x, i) => own(i, k));
        body += row('Take-home after tax', x => x.takeHome);
        return `<table><thead><tr><th></th>${ms.map((_, i) => `<th class="n">${esc(N(i))}</th>`).join('')}</tr></thead><tbody>${body}</tbody></table>
          ${j === 'US' && t.jointReturn ? '<p class="small muted">On a joint return there is one income tax bill; it is shown here in proportion to each income.</p>' : ''}`;
      },
      freelance() {
        const people = FP.members(FP.person(S.state));
        const rows = people.map(m => ({ m, f: FP.phPayslip(m.person).freelance })).filter(x => x.f);
        if (!rows.length) return '';
        const label = { eight: '8% flat rate', graduated: 'Graduated + 3% percentage tax' };
        return `<div class="card"><div class="card-head"><h2>Freelance tax</h2><p>Filed yourself, every quarter</p></div>
          <div class="table-wrap"><table><thead><tr><th></th>${rows.map(x => `<th class="n">${esc(couple() ? x.m.name : 'You')}</th>`).join('')}</tr></thead><tbody>
            <tr><td>Freelance income per month</td>${rows.map(x => `<td class="n">${m(x.f.monthly)}</td>`).join('')}</tr>
            <tr><td>8% option, per year</td>${rows.map(x => `<td class="n">${x.f.options.eight == null ? 'Not allowed (over ₱3M)' : m(x.f.options.eight)}</td>`).join('')}</tr>
            <tr><td>Graduated + 3%, per year</td>${rows.map(x => `<td class="n">${m(x.f.options.graduated)}</td>`).join('')}</tr>
            <tr><td><strong>Using</strong></td>${rows.map(x => `<td class="n"><strong>${label[x.f.method]}</strong></td>`).join('')}</tr>
            <tr><td>Pay each quarter (1701Q)</td>${rows.map(x => `<td class="n">${m(x.f.quarterly, 2)}</td>`).join('')}</tr>
            <tr><td>Set aside each month</td>${rows.map(x => `<td class="n">${m(x.f.setAsideMonthly, 2)}</td>`).join('')}</tr>
          </tbody></table></div>
          <p class="small muted">With a job as well, the 8% applies to all freelance income (no ₱250,000 deduction; that's already in your salary's tax table). It replaces the 3% percentage tax and is allowed up to ₱3M a year. The graduated route stacks freelance income, less a 40% standard deduction or your actual expenses, on top of your salary. Your employer only withholds on your salary, so keep the set-aside in a separate account.${rows.some(x => x.f.overVat) ? ' Over ₱3M a year you must register for VAT, which this doesn\'t model.' : ''}</p></div>`;
      },
      payslip() {
        const people = FP.members(FP.person(S.state));
        const semi = (S.period || (String((S.state.settings || {}).paydays || '30').includes(',') ? 'semi' : 'monthly')) === 'semi';
        const d = semi ? 2 : 1;
        const slips = people.map(m => FP.phPayslip(m.person));
        const c = x => m(x / d, 2);
        const row = (label, f, cls = '') => `<tr class="${cls}"><td>${label}</td>${slips.map(x => `<td class="n">${f(x)}</td>`).join('')}</tr>`;
        const types = FP.RULES.PH.memberTypes;
        return `<table><thead><tr><th>${semi ? 'Per payday (15th and 30th)' : 'Per month'}</th>${people.map(p => `<th class="n">${esc(couple() ? p.name : 'You')}</th>`).join('')}</tr></thead><tbody>
          ${row('Basic salary', x => c(x.basic))}
          ${slips.some(x => x.allowances) ? row('Non-taxable allowances', x => c(x.allowances)) : ''}
          ${row(`SSS <span class="small muted">(salary credit ${slips.map(x => m(x.msc)).join(' / ')})</span>`, x => `−${c(x.sss)}`)}
          ${slips.some(x => x.sssMpf) ? row('<span class="small muted">of which MPF (retirement savings)</span>', x => `<span class="small muted">${c(x.sssMpf)}</span>`) : ''}
          ${row('PhilHealth', x => `−${c(x.philhealth)}`)}
          ${row('Pag-IBIG', x => `−${c(x.pagibig)}`)}
          ${row('Taxable pay', x => c(x.taxableMonthly))}
          ${row('Withholding tax', x => `−${c(x.withholding)}`)}
          ${row('<strong>Net pay</strong>', x => `<strong>${c(x.net)}</strong>`, 'total-row')}
          </tbody></table>
          <p class="small muted">${people.map((p, i) => `${couple() ? esc(p.name) + ': ' : ''}${esc(types[slips[i].type] || 'Employee')}`).join(' · ')}. 13th month pay is paid separately; any amount over ₱90,000 is taxed in the year-end adjustment. Employers may round differently and settle the difference in December.</p>`;
      },
      gov() {
        const people = FP.members(FP.person(S.state));
        const slips = people.map(m => FP.phPayslip(m.person));
        const row = (label, f) => `<tr><td>${label}</td>${slips.map(x => `<td class="n">${f(x)}</td>`).join('')}</tr>`;
        return `<table><thead><tr><th>Per month</th>${people.map(p => `<th class="n">${esc(couple() ? p.name : 'Your employer')}</th>`).join('')}</tr></thead><tbody>
          ${row('SSS (incl. EC)', x => `${m(x.employer.sss, 2)} <span class="small muted">EC ${m(x.employer.ec)}</span>`)}
          ${row('PhilHealth', x => m(x.employer.philhealth, 2))}
          ${row('Pag-IBIG', x => m(x.employer.pagibig, 2))}
          ${row('<strong>Total</strong>', x => `<strong>${m(x.employer.total, 2)}</strong>`)}
          </tbody></table>
          <p class="small muted">SSS: 15% of the monthly salary credit (₱5,000 to ₱35,000, in ₱500 steps), 5% from you and 10% plus EC (₱10, or ₱30 from a ₱15,000 credit) from your employer; credit above ₱20,000 goes to your MPF retirement savings. PhilHealth: 5% of basic salary (₱10,000 floor, ₱100,000 ceiling), split in half. Pag-IBIG: 2% each on up to ₱10,000 (1% from you at ₱1,500 and below). Self-employed, voluntary and OFW members pay both shares; a kasambahay earning under ₱5,000 pays nothing.</p>`;
      },
      cpf({ cur }) {
        const t = cur.tax;
        const ms = t.members || [t];
        const people = FP.members(FP.person(S.state));
        if (!t.cpfWage) return `<p class="muted">No CPF: foreigners do not contribute.</p>`;
        const row = (label, f) => `<tr><td>${label}</td>${ms.map((x, i) => `<td class="n">${f(x, i)}</td>`).join('')}</tr>`;
        const band = i => FP.cpfBand(people[i].person.age);
        return `<table>${couple() ? `<thead><tr><th></th>${ms.map((_, i) => `<th class="n">${esc(N(i))}</th>`).join('')}</tr></thead>` : ''}<tbody>
          ${row('Wages subject to CPF', x => m(x.cpfWage))}
          ${row('Employee share', (x, i) => `${m(x.cpfEmployee)} <span class="small muted">${pct(x.cpfWage ? band(i).employee : 0, 0)}</span>`)}
          ${row('Employer share', (x, i) => `${m(x.cpfEmployer)} <span class="small muted">${pct(x.cpfWage ? band(i).employer : 0, 1)}</span>`)}
          ${row('Ordinary Account', x => m(x.cpfAlloc.oa))}
          ${row('Special / Retirement', x => m(x.cpfAlloc.sa))}
          ${row('MediSave', x => m(x.cpfAlloc.ma))}</tbody></table>
          <p class="small muted">Ceilings: ${m(FP.RULES.SG.cpf.owCeilingMonthly)}/month ordinary wages, ${m(FP.RULES.SG.cpf.annualCeiling)}/year total, per person.</p>`;
      }
    }
  };

  V.budget = {
    render() {
      const ex = S.state.expenses;
      const typeOpts = Object.entries(FP.EXPENSE_TYPES).map(([k, v]) => [k, v.label]);
      const ownerCell = (x, list) => couple() ? `<td class="owner"><select aria-label="Whose" data-list="${list}" data-id="${x.id}" data-field="owner">${OWNERS().map(([k, l]) => `<option value="${k}" ${k === (x.owner || 'joint') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td>` : '';
      return `
        <div class="page-head"><span class="eyebrow">Monthly spending</span><h1>Budget</h1>
          <p>${couple() ? `Tag each item as shared or ${esc(N(0))}'s or ${esc(N(1))}'s, and by how much it matters. ` : 'Tag each item by how much it matters to you. '}The plan never touches Essential or Protected lifestyle items; it only trims Flexible ones, by the percentage you set on the Plan page.</p></div>
        ${slot('summary', 'card')}
        <div class="card"><div class="card-head"><h2>Items</h2><p>Monthly amounts; divide annual bills by 12</p></div>
          <div class="table-wrap"><table class="edit-table"><thead><tr><th>Item</th><th class="n">Per month</th><th>Type</th>${couple() ? '<th>Whose</th>' : ''}<th></th></tr></thead><tbody>
          ${ex.map(e => `<tr>
            <td><input aria-label="Item name" value="${esc(e.name)}" data-list="expenses" data-id="${e.id}" data-field="name"></td>
            <td class="amount"><div class="affix"><span>${sym()}</span><input aria-label="Monthly amount" class="num" type="number" min="0" step="10" value="${e.monthly}" data-list="expenses" data-id="${e.id}" data-field="monthly" data-kind="num"></div></td>
            <td class="kind"><select aria-label="Type" data-list="expenses" data-id="${e.id}" data-field="type">${typeOpts.map(([k, l]) => `<option value="${k}" ${k === e.type ? 'selected' : ''}>${l}</option>`).join('')}</select></td>
            ${ownerCell(e, 'expenses')}
            <td class="del"><button class="ghost" data-action="del-expense" data-id="${e.id}" aria-label="Remove ${esc(e.name)}">✕</button></td></tr>`).join('')}
          </tbody></table></div>
          <div class="actions"><button data-action="add-expense" class="primary">Add item</button></div>
        </div>
        <div class="tips">${Object.values(FP.EXPENSE_TYPES).map(t => `<div class="tip"><h3>${t.label}</h3><p>${t.hint}</p></div>`).join('')}</div>`;
    },
    slots: {
      summary({ plan }) {
        const sp = plan.spend;
        const total = sp.total || 1;
        const seg = [['essential', '--s2'], ['lifestyle', '--s3'], ['flexible', '--s7']];
        return `<div class="card-head"><h2>${pm(sp.total)} a month</h2><p>${m(sp.total)} a year</p></div>
          <div class="bar3" role="img" aria-label="Spending split">${seg.map(([k, c]) => `<span style="flex:${sp[k] / total};background:var(${c})"></span>`).join('')}</div>
          <div class="table-wrap"><table><thead><tr><th>Type</th><th class="n">Per month</th><th class="n">Share</th><th class="n">Plan trims</th></tr></thead><tbody>
          ${seg.map(([k, c]) => `<tr><td><span class="legend"><span><i style="background:var(${c})"></i>${FP.EXPENSE_TYPES[k].label}</span></span></td>
            <td class="n">${pm(sp[k])}</td><td class="n">${pct(sp[k] / total, 0)}</td><td class="n">${k === 'flexible' && sp.trimmed ? `−${pm(sp.trimmed)}` : '–'}</td></tr>`).join('')}
          </tbody></table></div>
          ${couple() ? (() => {
            const by = { joint: 0, a: 0, b: 0 };
            for (const e of S.state.expenses) by[e.owner === 'a' || e.owner === 'b' ? e.owner : 'joint'] += Math.max(0, +e.monthly || 0);
            return `<div class="table-wrap"><table><thead><tr><th>Whose</th><th class="n">Per month</th><th class="n">Share</th></tr></thead><tbody>
              ${OWNERS().map(([k, l]) => `<tr><td>${esc(l)}</td><td class="n">${m(by[k])}</td><td class="n">${pct(by[k] * 12 / total, 0)}</td></tr>`).join('')}</tbody></table></div>`;
          })() : ''}`;
      }
    }
  };

  V.accounts = {
    render() {
      const j = J();
      const kinds = Object.entries(FP.ACCOUNT_KINDS);
      return `
        <div class="page-head"><span class="eyebrow">Balances</span><h1>Accounts</h1>
          <p>Everything you own and owe${couple() ? ', shared or in either name' : ''}. The type decides how the account is taxed in projections. For debts, enter the interest rate so the plan can rank payoff against investing.</p></div>
        ${slot('summary', 'kpis')}
        <div class="card"><div class="card-head"><h2>Accounts</h2><p>Update balances monthly on the Monitor page</p></div>
          <div class="table-wrap"><table class="edit-table"><thead><tr><th>Name</th><th>Type</th><th class="n">Balance</th><th class="n">Rate</th>${couple() ? '<th>Whose</th>' : ''}<th></th></tr></thead><tbody>
          ${S.state.accounts.map(a => `<tr>
            <td><input aria-label="Account name" value="${esc(a.name)}" data-list="accounts" data-id="${a.id}" data-field="name"></td>
            <td class="kind"><select aria-label="Account type" data-list="accounts" data-id="${a.id}" data-field="kind">
              ${kinds.filter(([k, v]) => v.j.includes(j) || k === a.kind).map(([k, v]) => `<option value="${k}" ${k === a.kind ? 'selected' : ''}>${v.label}</option>`).join('')}</select></td>
            <td class="amount"><div class="affix"><span>${sym()}</span><input aria-label="Balance" class="num" type="number" min="0" step="100" value="${a.balance}" data-list="accounts" data-id="${a.id}" data-field="balance" data-kind="num"></div></td>
            <td class="rate"><div class="affix"><input aria-label="Interest rate" class="num" type="number" min="0" step="0.1" value="${+((+a.rate || 0) * 100).toFixed(2)}" data-list="accounts" data-id="${a.id}" data-field="rate" data-kind="pct"><span>%</span></div></td>
            ${couple() ? `<td class="owner"><select aria-label="Whose" data-list="accounts" data-id="${a.id}" data-field="owner">${OWNERS().map(([k, l]) => `<option value="${k}" ${k === (a.owner || 'joint') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></td>` : ''}
            <td class="del"><button class="ghost" data-action="del-account" data-id="${a.id}" aria-label="Remove ${esc(a.name)}">✕</button></td></tr>`).join('')}
          </tbody></table></div>
          <div class="actions"><button data-action="add-account" class="primary">Add account</button></div>
        </div>
        ${slot('statements')}`;
    },
    slots: {
      statements() {
        const s = S.state;
        const all = (s.statements || []).slice().sort((a, b) => String(b.periodEnd || '').localeCompare(String(a.periodEnd || '')));
        const head = '<div class="card-head"><h2>Bank statements</h2><p>Balances and spending you haven\'t logged</p></div>';
        if (!all.length) {
          return `<div class="card">${head}
            <p class="small muted">Post a statement (PDF or CSV from the bank or e-wallet app, or a screenshot) in the Discord channel, use <code>/statement</code>, or drop it into the <code>Statements</code> folder next to your data. The account's balance is set from it, spending you already logged is matched, and the rest waits here for you to add.</p>
            <p class="small muted">Password-protected PDFs open with passwords saved on the PC only (<code>node passwords.js add gcash</code> in the bot folder). Never send a password in Discord.</p></div>`;
        }
        const st = all.find(x => x.id === S.stmt) || all.find(x => x.txns.some(t => t.status === 'new')) || all[0];
        const day = d => (d ? new Date(`${d}T12:00:00`).toLocaleDateString('en', { month: 'short', day: 'numeric' }) : '?');
        const name = x => `${esc(x.bank || 'Bank')}${x.card ? ' card' : ''}${x.last4 ? ` ••${esc(x.last4)}` : ''}`;
        const acctOf = x => (s.accounts || []).find(a => a.id === x.accountId);
        const list = all.slice(0, 8).map(x => {
          const n = x.txns.filter(t => t.status === 'new').length;
          return `<tr class="${x.id === st.id ? 'hl' : ''}"><td><button type="button" class="ghost-link" data-action="stmt-open" data-id="${x.id}">${name(x)}</button></td>
            <td>${day(x.periodStart)} – ${day(x.periodEnd)}</td><td>${acctOf(x) ? esc(acctOf(x).name) : '<span class="muted">not linked</span>'}</td>
            <td class="n">${x.closing != null ? m(x.closing, 2) : '–'}</td><td class="n">${n ? `<span class="chip warning">${n} to review</span>` : '<span class="muted">done</span>'}</td></tr>`;
        }).join('');
        const sum = FP.summarizeStatement(st);
        const acct = acctOf(st);
        const CHIP = { logged: ['good', 'Logged'], transfer: ['', 'Transfer'], salary: ['good', 'Pay'], income: ['', 'Money in'], new: ['warning', 'New'], added: ['good', 'Added'], skipped: ['', 'Not spending'] };
        const opts = id => `<option value="">Uncategorised</option>${s.expenses.map(e => `<option value="${e.id}" ${e.id === id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}`;
        const rows = st.txns.slice().sort((a, b) => String(b.date).localeCompare(String(a.date))).map(t => {
          const [cls, label] = CHIP[t.status] || ['', t.status];
          const isNew = t.status === 'new';
          const item = isNew ? `<select aria-label="Budget item for ${esc(t.desc)}" data-stmt-item="${t.id}">${opts(t.expenseId)}</select>`
            : esc(((s.expenses || []).find(e => e.id === t.expenseId) || {}).name || '');
          return `<tr><td>${isNew ? `<input type="checkbox" data-stmt-tx="${t.id}" checked aria-label="Add ${esc(t.desc)}">` : ''}</td>
            <td class="nowrap">${day(t.date)}</td><td>${esc(t.desc)}<span class="st-inline"><span class="chip ${cls}">${label}</span></span></td><td class="n ${t.amount > 0 ? 'delta-good' : ''}">${t.amount > 0 ? '+' : '−'}${m(Math.abs(t.amount), 2)}</td>
            <td class="st-col"><span class="chip ${cls}">${label}</span></td><td>${item}</td></tr>`;
        }).join('');
        const conf = st.confidence === 'high' ? 'Opening, money in and out add up to the closing balance.' : st.confidence === 'medium' ? 'The balances couldn\'t be cross-checked: look over the amounts.' : 'The balances don\'t add up: some lines may be misread, so check the amounts before adding.';
        return `<div class="card">${head}
          <div class="table-wrap"><table><thead><tr><th>Statement</th><th>Period</th><th>Account</th><th class="n">Closing</th><th class="n">Review</th></tr></thead><tbody>${list}</tbody></table></div>
          <h3>${name(st)}, ${day(st.periodStart)} – ${day(st.periodEnd)}</h3>
          <p class="small ${st.confidence === 'low' ? 'warn-ink' : 'muted'}">${conf} ${st.card ? `Spent ${m(st.moneyOut)}, paid ${m(st.moneyIn)}` : `In ${m(st.moneyIn)}, out ${m(st.moneyOut)}`}.${sum.logged.length ? ` ${sum.logged.length} already logged.` : ''}</p>
          <div class="form"><div class="field"><label for="stmt-acct">Surplus account</label><select id="stmt-acct" data-stmt-acct="${st.id}">
            ${acct ? '' : '<option value="" selected>Pick the account…</option>'}<option value="new">New account: ${name(st)}</option>
            ${(s.accounts || []).map(a => `<option value="${a.id}" ${acct && a.id === acct.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select></div></div>
          ${acct ? `<p class="small muted">${st.balanceApplied ? `Balance set to ${m(+acct.balance || 0, 2)} from this statement.` : 'A newer statement set this account\'s balance.'}</p>` : ''}
          <div class="table-wrap"><table class="stmt-txns"><thead><tr><th></th><th>Date</th><th>Description</th><th class="n">Amount</th><th class="st-col">Status</th><th>Budget item</th></tr></thead><tbody>${rows}</tbody></table></div>
          <div class="actions">${sum.fresh.length ? `<button type="button" class="primary" data-action="stmt-add" data-id="${st.id}">Add selected to spending</button>
            <button type="button" class="btn" data-action="stmt-skip" data-id="${st.id}">Mark selected not spending</button>` : ''}
            <button type="button" class="ghost" data-action="stmt-del" data-id="${st.id}">Delete statement</button></div></div>`;
      },
      summary({ plan }) {
        const b = plan.balances;
        const tile = (label, value, sub) => `<div class="kpi"><span class="label">${label}</span><span class="value">${value}</span><span class="sub">${sub}</span></div>`;
        const tiles = [
          tile('Net worth', m(b.netWorth), `${m(b.assets)} assets − ${m(b.debt)} debt`),
          tile('Cash', m(b.cash), `${(b.cash / (plan.monthlyProtected || 1)).toFixed(1)} months of spending`),
          tile('Invested (taxable)', m(b.taxable), 'Brokerage accounts')
        ];
        if (J() === 'SG') tiles.push(tile('CPF', m(b.cpf), 'OA + SA/RA + MA'), tile('SRS', m(b.deferred), 'Tax-deferred'));
        else if (J() === 'PH') tiles.push(tile('Pag-IBIG savings', m(b.cpf), 'Regular savings, paid out at retirement'), tile('PERA', m(b.taxFree), 'Tax-free retirement account'));
        else tiles.push(tile('Tax-deferred', m(b.deferred), '401(k), Traditional IRA'), tile('Tax-free', m(b.taxFree), 'Roth, HSA'));
        if (couple()) {
          const by = { joint: 0, a: 0, b: 0 };
          for (const a of S.state.accounts) {
            const sign = (FP.ACCOUNT_KINDS[a.kind] || {}).bucket === 'debt' ? -1 : 1;
            by[a.owner === 'a' || a.owner === 'b' ? a.owner : 'joint'] += sign * Math.max(0, +a.balance || 0);
          }
          tiles.splice(1, 0, tile('Whose', `${m(by.joint)}`, `shared · ${esc(N(0))} ${m(by.a)} · ${esc(N(1))} ${m(by.b)}`));
        }
        return tiles.join('');
      }
    }
  };

  function whoTable(plan, full) {
    const w = FP.whoPays(S.state, plan);
    if (!w) return '';
    const ms = w.members;
    const row = (label, f, cls = '') => `<tr class="${cls}"><td>${label}</td>${ms.map(x => `<td class="n">${f(x)}</td>`).join('')}</tr>`;
    const neg = ms.find(x => x.left < 0);
    const splitLabel = { leftover: 'so each of you keeps the same share of your pay', income: 'in proportion to take-home pay', equal: 'half each' }[w.split];
    return `<table><thead><tr><th>Per month</th>${ms.map(x => `<th class="n">${esc(x.name)}</th>`).join('')}</tr></thead><tbody>
      ${row('Take-home pay', x => pm(x.takeHome))}
      ${full ? row('Own spending', x => `−${pm(x.personal)}`) : ''}
      ${ms.some(x => x.ownGoals) ? row('Own goals', x => (x.ownGoals ? `−${pm(x.ownGoals)}` : '–')) : ''}
      ${row('Into the joint account', x => `−${pm(x.jointShare)} <span class="small muted">${pct(x.ratio, 0)}</span>`)}
      ${row('<strong>Personal money</strong>', x => `<strong>${pm(x.left)}</strong>`)}
      </tbody></table>
      <p class="small muted">The joint account takes ${pm(w.jointCosts)} a month: ${pm(w.jointExpenses)} of shared bills and ${pm(w.jointSavings)} of savings and investing, including what goes into each person's ${J() === 'SG' ? 'SRS and CPF' : J() === 'PH' ? 'PERA' : 'retirement accounts'}. It is split ${splitLabel}.</p>
      ${neg ? `<p class="small"><span class="chip critical">Short</span> ${esc(neg.name)}'s own spending is more than this split leaves. Try "Each keeps the same % of pay", or move some items to Shared.</p>` : ''}`;
  }

  V.plan = {
    render() {
      const j = J();
      const vehicles = j === 'PH' ? [['pera', 'PERA']] : j === 'SG' ? [['srs', 'SRS'], ['cpfTopUp', 'CPF cash top-up']]
        : [['k401', '401(k)'], ['tradIra', 'Traditional IRA'], ['rothIra', 'Roth IRA'], ['hsa', 'HSA']];
      const cur = [];
      (couple() ? [0, 1] : [0]).forEach(i => vehicles.forEach(([k, l]) =>
        cur.push(numField(`current.${k}${i ? '_b' : ''}`, `${couple() ? `${esc(N(i))}: ` : ''}${l} per year`, { prefix: sym(), step: 100 }))));
      cur.push(numField('current.investMonthly', couple() ? 'Investing per month (both of you)' : 'Investing per month (taxable)', { prefix: sym(), step: 50 }));
      cur.push(numField('current.extraDebtMonthly', 'Extra debt payments per month', { prefix: sym(), step: 50, hint: 'Above the minimums in your budget' }));
      return `
        <div class="page-head"><span class="eyebrow">Savings order of operations</span><h1>Plan</h1>
          <p>Set how much lifestyle you're willing to give up (it can be none). The plan sends all your spare money to the next most valuable place, using tax relief before taxable investing.</p></div>
        <div class="grid g2">
          <div class="card"><h2>Lifestyle guardrails</h2><div class="stack">
            ${sliderField('settings.flexTrimPct', 'Trim flexible spending by', 0, 0.5, 0.05, 'pct', 'Essential and protected lifestyle items are never trimmed.')}
            ${sliderField('settings.bufferPct', 'Keep as guilt-free money', 0, 0.5, 0.05, 'pct', 'Share of your surplus left unassigned, to spend however you like.')}
            ${sliderField('settings.emergencyMonths', 'Emergency fund target', 0, 12, 1, 'months', 'Months of spending held in cash.')}
            ${sliderField('settings.raiseSavePct', 'Save this share of future raises', 0, 1, 0.1, 'pct', 'Your lifestyle still grows with the rest. Used in the Future projection.')}
          </div></div>
          <div class="card"><h2>What you do today</h2><p class="small muted">Used for the "Today" comparisons and the current-path projection.</p><div class="form">${cur.join('')}</div></div>
        </div>
        <div class="card"><div class="card-head"><h2>Your plan for the next 12 months</h2><p>In priority order</p></div>${slot('steps', 'table-wrap')}</div>
        <div class="grid g2">
          ${couple() ? `<div class="card"><div class="card-head"><h2>Who pays what each month</h2></div>
            ${selectField('household.split', 'Split shared costs', [['leftover', 'Each keeps the same % of pay'], ['income', 'In proportion to take-home pay'], ['equal', '50/50']])}
            ${slot('who', 'table-wrap')}</div>` : ''}
          <div class="card"><h2>Today versus plan</h2>${slot('compare', 'table-wrap')}</div>
          <div class="card"><h2>How to invest it</h2>${slot('alloc')}</div>
        </div>
        <div class="stack"><h2>Tax moves for ${j === 'US' ? 'the US' : FP.RULES[j].label}</h2>${slot('tips', 'tips')}</div>`;
    },
    slots: {
      steps({ plan, cur }) {
        if (!(cur.tax.takeHome > 0)) return `<p class="empty-chart">No plan yet. Add your pay on <a href="#income">Income &amp; tax</a> and your spending on <a href="#budget">Budget</a>, and the steps appear here in priority order.</p>`;
        if (plan.deficit > 0) return `<p>Spending is ${pm(plan.deficit)} a month above take-home pay, so nothing is left to allocate. Raise the trim, move items to Flexible, or revisit essentials.</p>`;
        const rows = plan.steps.map(s => `<tr class="${s.skipped ? 'skipped' : ''}"><td><strong>${esc(s.title)}</strong>${s.employerMatch ? `<div class="small delta-good">+${m(s.employerMatch)} from your employer</div>` : ''}</td>
          <td class="n">${s.skipped ? '–' : m(s.perMonth != null ? s.perMonth : s.amount / 12)}</td><td class="n">${s.skipped ? '–' : m(s.amount)}</td>
          <td class="n">${s.taxSaved > 1 ? m(s.taxSaved) : '–'}</td><td class="why">${esc(s.why)}${!s.skipped && s.target > s.amount + 10 ? ` <em>${m(s.target - s.amount)} of room left.</em>` : ''}</td></tr>`).join('');
        const tot = planInvested(plan);
        return `<table><thead><tr><th>Step</th><th class="n">Per month</th><th class="n">Per year</th><th class="n">Tax saved</th><th>Why</th></tr></thead>
          <tbody>${rows}</tbody><tfoot><tr><td>Total put to work</td><td class="n">${pm(tot)}</td><td class="n">${m(tot)}</td><td class="n">${m(plan.taxSaved)}</td>
          <td class="why">Plus ${pm(plan.buffer)}/month guilt-free money${J() === 'SG' ? ` and ${pm(plan.taxPlan.cpfEmployee + plan.taxPlan.cpfEmployer)}/month into CPF automatically` : J() === 'PH' ? ` and ${pm(plan.taxPlan.sssEmployee + plan.taxPlan.sssEmployer + plan.taxPlan.govSavingsFlow)}/month into SSS and Pag-IBIG automatically` : ''}.</td></tr></tfoot></table>`;
      },
      who({ plan }) { return whoTable(plan, true); },
      compare({ plan, cur }) {
        const r = (l, a, b, f = m) => `<tr><td>${l}</td><td class="n">${f(a)}</td><td class="n">${f(b)}</td></tr>`;
        return `<table><thead><tr><th></th><th class="n">Today</th><th class="n">Plan</th></tr></thead><tbody>
          ${r('Tax per year', cur.tax.totalTax, plan.taxPlan.totalTax)}
          ${r('Spending per month', cur.spend.total / 12, plan.spend.kept / 12)}
          ${r('Saved and invested per year', cur.tax.voluntaryTotal + cur.investing + cur.debtPaydown, planInvested(plan))}
          ${r('Employer money per year', cur.employer, plan.employer)}
          ${r('Left over per month', Math.max(0, cur.leftover) / 12, plan.buffer / 12)}
          ${r('Savings rate', cur.savingsRate, plan.savingsRate, x => pct(x, 0))}</tbody></table>
          <p class="small muted">"Today" assumes money left over sits in a bank account. In practice it usually gets spent, which is why giving it a job matters.</p>`;
      },
      alloc({ plan }) {
        const a = FP.allocation(plan.person);
        const loc = J() === 'SG'
          ? 'CPF SA/RA already behaves like a 4% bond, so you can hold a little more in equities elsewhere.'
          : J() === 'PH'
          ? 'Put equity funds inside PERA first: their dividends and interest are tax-free there.'
          : 'Hold bonds in the 401(k) or IRA, stocks in Roth and taxable accounts.';
        return `<div class="bar3" role="img" aria-label="${a.stocks}% stocks, ${a.bonds}% bonds"><span style="flex:${a.stocks};background:var(--s1)"></span><span style="flex:${a.bonds};background:var(--s2)"></span></div>
          <table><tbody>${a.lines.map((l, i) => `<tr><td><span class="legend"><span><i style="background:var(--s${i + 1})"></i>${l.label}</span></span><div class="small muted">${l.how}</div></td><td class="n">${l.pct}%</td></tr>`).join('')}</tbody></table>
          <p class="small muted">${FP.RISK[S.state.profile.risk].label} profile at age ${S.state.profile.age}. ${loc} Change the risk profile on the Future page.</p>`;
      },
      tips({ plan }) {
        return FP.tips(S.state, plan).map(t => `<div class="tip"><h3>${esc(t.title)}</h3><p>${esc(t.body)}</p></div>`).join('');
      }
    }
  };

  function pensionFields(j, i) {
    const pre = i ? 'partner' : 'profile';
    const who = couple() ? `${esc(N(i))}: ` : '';
    const est = (() => {
      const st = JSON.parse(JSON.stringify(S.state));
      st.profile.pensionMonthly = 0;
      if (st.partner) st.partner.pensionMonthly = 0;
      const pe = FP.pensionFor(FP.person(st));
      return Math.round((pe.streams[i] || pe.streams[0]).annual / 12);
    })();
    if (j === 'SG') {
      return numField(`${pre}.pensionMonthly`, `${who}Other pension per month`, { prefix: sym(), step: 50, hint: 'CPF LIFE is modelled from CPF balances' }) +
        numField(`${pre}.pensionAge`, `${who}Pension starts at`, { step: 1, max: 75 });
    }
    const label = j === 'PH' ? 'SSS pension' : 'Social Security';
    return numField(`${pre}.pensionMonthly`, `${who}${label} per month`, { prefix: sym(), step: j === 'PH' ? 500 : 50, blankZero: true, placeholder: `≈ ${est.toLocaleString('en-US')} estimated`, hint: j === 'PH' ? 'Blank uses the SSS formula' : 'From ssa.gov; blank uses an estimate' }) +
      numField(`${pre}.pensionAge`, `${who}${j === 'PH' ? 'SSS pension from' : 'Claim at'}`, { step: 1, max: 75, hint: j === 'PH' ? 'Optional from 60, compulsory at 65' : '' });
  }

  V.future = {
    render() {
      const j = J();
      return `
        <div class="page-head"><span class="eyebrow">In today's money</span><h1>Future</h1>
          <p>Year-by-year projection of the plan against your current path, after inflation. Shaded band: the middle 80% of ${300} simulated market paths.</p></div>
        ${couple() ? `<div class="seg who-seg" role="group" aria-label="Whose future">${[['', 'Together'], ['a', N(0)], ['b', N(1)]].map(([k, l]) => `<button type="button" data-action="future-who" data-who="${k}" ${(S.futureWho || '') === k ? 'aria-pressed="true" class="on"' : 'aria-pressed="false"'}>${esc(l)}</button>`).join('')}</div>
          ${fWho() ? `<p class="small muted">${esc(N(fWho() === 'b' ? 1 : 0))}'s own pay, personal accounts and goals, plus ${Math.round((FP.personalState(S.state, fWho()).share || 0.5) * 100)}% of everything shared (${S.state.household.split === 'equal' ? 'you split costs equally' : 'their share of take-home pay'}). Retirement is in the same year as the household plan.</p>` : ''}
          ${slot('people')}` : ''}
        ${slot('stats', 'kpis')}
        <div class="card"><div class="card-head"><h2>Net worth by age</h2><p>${j === 'SG' ? 'Including CPF until it converts to CPF LIFE income at 65' : j === 'PH' ? 'Including PERA, MP2 and Pag-IBIG savings' : 'Including retirement accounts, before tax on withdrawals'}</p></div>
          <div class="chart-box"><canvas id="ch-future" aria-label="Projected net worth by age, plan versus current path"></canvas></div></div>
        <div class="grid g-side">
          ${fWho() ? `<div class="card"><h2>Assumptions</h2><p class="small muted">Retirement age, returns, inflation and pensions are set for both of you in the <button type="button" class="ghost-link" data-action="future-who" data-who="">Together</button> view.</p></div>` : `<div class="card"><h2>Assumptions</h2><div class="form">
            ${numField('profile.retireAge', fc() ? `Retire when ${esc(N(0))} is` : 'Retire at', { step: 1, max: 80, hint: fc() ? `${esc(N(1))} will be ${(+S.state.profile.retireAge || 0) + (+S.state.partner.age || 0) - (+S.state.profile.age || 0)}. You retire together.` : '' })}
            ${numField('profile.lifeExpectancy', fc() ? `Plan until ${esc(N(0))} is` : 'Plan until age', { step: 1, max: 110 })}
            ${selectField('profile.risk', 'Risk profile', Object.entries(FP.RISK).map(([k, v]) => [k, `${v.label} (${pct(v.nominal)} a year)`]))}
            ${numField('profile.expectedReturn', 'Override return', { pct: true, suffix: '%', step: 0.1, blankZero: true, placeholder: 'Use profile', hint: 'Nominal, before inflation' })}
            ${numField('profile.inflation', 'Inflation', { pct: true, suffix: '%', step: 0.1 })}
            ${numField('profile.salaryGrowth', 'Pay growth', { pct: true, suffix: '%', step: 0.1 })}
            ${numField('profile.cashRate', 'Savings account rate', { pct: true, suffix: '%', step: 0.1 })}
            ${numField('profile.retirementSpendPct', 'Retirement spending', { pct: true, suffix: '% of today', step: 5, hint: '100% keeps today\'s lifestyle' })}
            ${pensionFields(j, 0)}
            ${fc() ? pensionFields(j, 1) : ''}
            ${j === 'SG' ? numField('profile.cpfHousingMonthly', 'CPF OA used for mortgage', { prefix: sym(), suffix: '/mo', step: 50, hint: fc() ? 'Both of you combined; leaves CPF for your home' : 'Leaves CPF and goes into your home' }) : ''}
          </div></div>`}
          <div class="card"><h2>Milestones</h2>${slot('milestones', 'table-wrap')}</div>
        </div>`;
    },
    slots: {
      stats({ prP, prC, mcP, mcC, scP }) {
        const early = FP.earliestRetirement(S.state, scP);
        const tile = (label, value, sub) => `<div class="kpi"><span class="label">${label}</span><span class="value">${value}</span><span class="sub">${sub}</span></div>`;
        const lasts = pr => (pr.shortfallAge === null ? `Past ${pr.end}` : `Age ${pr.shortfallAge}`);
        return [
          tile('Odds money lasts', pct(mcP.successRate, 0), `Current path ${pct(mcC.successRate, 0)}`),
          tile(`At ${prP.retireAge} with plan`, compact(prP.atRetire.total, true), `Current path ${compact(prC.atRetire.total, true)}`),
          tile('Money lasts until', lasts(prP), `Current path: ${lasts(prC)}`),
          tile('Earliest retirement', early === null ? 'Not yet' : `Age ${early}`, early === null ? 'Savings run short even at 75' : `Keeping ${pm(scP.retireSpend)}/month spending`),
          tile(J() === 'SG' ? 'CPF LIFE payout' : J() === 'PH' ? 'SSS pension' : 'Social Security', pm(J() === 'SG' ? prP.cpfAnnuity : prP.pension.annual), J() === 'SG' ? `From ${FP.RULES.SG.cpf.lifeStartAge}, estimated${fc() ? ', both of you' : ''}` : fc() ? prP.pension.streams.map((s, i) => `${esc(N(i))} ${pm(s.annual)} from ${s.ownAge || s.age}`).join(' · ') : `From ${prP.pension.age}`)
        ].join('');
      },
      people() {
        if (fWho()) return '';
        const rows = ['a', 'b'].map(w => {
          const ps = FP.personalState(S.state, w);
          const plan = FP.buildPlan(ps);
          const pr = FP.project(ps, FP.scenarioFromPlan(ps, plan));
          const nw = FP.balances(ps).netWorth;
          return `<tr><td><strong>${esc(N(w === 'b' ? 1 : 0))}</strong></td><td class="n">${Math.round(ps.share * 100)}%</td><td class="n">${compact(nw, true)}</td><td class="n">${compact(pr.atRetire.total, true)} <span class="muted small">at ${pr.retireAge}</span></td><td class="n">${pr.shortfallAge === null ? `Past ${pr.end}` : `Age ${pr.shortfallAge}`}</td>
            <td class="n"><button type="button" class="ghost-link" data-action="future-who" data-who="${w}">See</button></td></tr>`;
        }).join('');
        return `<div class="card"><div class="card-head"><h2>Each of you</h2><p>Own money plus a share of the joint accounts, bills and goals.</p></div>
          <div class="table-wrap"><table><thead><tr><th></th><th class="n">Share of joint</th><th class="n">Net worth now</th><th class="n">With the plan</th><th class="n">Money lasts</th><th></th></tr></thead><tbody>${rows}</tbody></table></div></div>`;
      },
      milestones({ prP, prC }) {
        const ages = prP.rows.filter(r => (r.age - prP.rows[0].age) % 5 === 0 || r.age === prP.retireAge);
        return `<table><thead><tr><th>${fc() ? esc(N(0)) + "'s age" : 'Age'}</th><th class="n">Plan</th><th class="n">Current path</th><th class="n">Plan, spendable</th></tr></thead><tbody>
          ${ages.map(r => { const c = prC.rows.find(x => x.age === r.age); return `<tr${r.age === prP.retireAge ? ' style="font-weight:600"' : ''}><td>${r.age}${r.age === prP.retireAge ? ' · retire' : ''}</td><td class="n">${compact(r.total, true)}</td><td class="n">${compact(c ? c.total : 0, true)}</td><td class="n">${compact(r.investable, true)}</td></tr>`; }).join('')}
          </tbody></table>`;
      }
    },
    charts({ prP, prC, mcP }) {
      const labels = prP.rows.map(r => r.age);
      const s1 = cssVar('--s1');
      drawChart('ch-future', {
        type: 'line',
        data: {
          labels,
          datasets: [
            { label: '90th percentile', data: mcP.p90, borderWidth: 0, pointRadius: 0, fill: '+1', backgroundColor: hexA(s1, 0.14), order: 3 },
            { label: '10th percentile', data: mcP.p10, borderWidth: 0, pointRadius: 0, fill: false, order: 3 },
            { label: 'Plan', data: prP.rows.map(r => r.total), borderColor: s1, backgroundColor: s1, borderWidth: 2, pointRadius: 0, pointHoverRadius: 5, tension: 0.25, order: 1 },
            { label: 'Current path', data: prC.rows.map(r => r.total), borderColor: cssVar('--s2'), backgroundColor: cssVar('--s2'), borderWidth: 2, borderDash: [5, 4], pointRadius: 0, pointHoverRadius: 5, tension: 0.25, order: 2 }
          ]
        },
        options: {
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: { grid: { display: false }, ticks: { maxTicksLimit: 12 }, title: { display: true, text: fc() ? `${N(0)}'s age` : fWho() ? `${N(fWho() === 'b' ? 1 : 0)}'s age` : 'Age' } },
            y: { grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { callback: v => compact(v) } }
          },
          plugins: {
            legend: { position: 'bottom', labels: { filter: i => !i.text.includes('percentile'), boxWidth: 10, boxHeight: 10 } },
            tooltip: { callbacks: { title: i => `Age ${i[0].label}`, label: c => `${c.dataset.label}: ${m(c.raw)}` } },
            retireLine: { age: prP.retireAge }
          }
        }
      });
    }
  };

  /* ---------- Roadmap: life stages, net worth over time, Jarvis plans ---------- */
  const STAGE = {
    found: { name: 'Foundation', line: 'Make surprises harmless before anything else.', color: '--s7' },
    build: { name: 'Build', line: 'Invest every month and save toward the first big purchase.', color: '--s3' },
    buy: { name: 'Big purchases', line: 'Buy when the down payment leaves the emergency fund whole and payments fit.', color: '--s2' },
    grow: { name: 'Grow', line: 'The loans are running; raises go to investing, not to spending.', color: '--s1' },
    free: { name: 'Work optional', line: 'Savings start to buy back your time.', color: '--s4' },
    retire: { name: 'Retirement', line: 'Live on savings, SSS and Pag-IBIG.', color: '--s6' }
  };
  const ageLabel = () => (couple() ? `${N(0)}'s age` : 'Age');
  const yearsWord = n => `${n} year${n === 1 ? '' : 's'}`;
  function ensureEvents() {
    // First visit: the events you said you plan around (car, home), at their earliest comfortable age.
    if (!Array.isArray(S.state.lifeEvents)) {
      S.state.lifeEvents = [FP.newLifeEvent('car'), FP.newLifeEvent('home')];
      FP.save(S.state);
    }
  }
  function stageActions(st, rm) {
    const plan = rm.plan;
    const out = [];
    if (st.key === 'found') {
      for (const s of plan.steps.filter(x => !x.skipped && /^(ef-|debt-)/.test(x.id)).slice(0, 3)) out.push(`${esc(s.title)}: ${m(s.amount)}`);
      out.push(`Health cover (HMO) for each of you, and life insurance once someone depends on your pay`);
    }
    if (st.key === 'build') {
      const inv = sum(plan.allocs.filter(a => ['taxable', 'deferred', 'taxFree'].includes(a.bucket)).map(a => a.amount));
      if (inv > 0) out.push(`Invest ${pm(inv)} a month (the Plan tab says where: PERA, MP2, index funds)`);
      const next = rm.events.find(e => e.age && e.age > st.from - 1);
      if (next) {
        const need = next.projection.cashOut;
        const months = Math.max(1, (next.age - rm.a0) * 12);
        out.push(`Down payment and fees for the ${esc(next.e.name.toLowerCase())}: ${m(need)} by ${next.age}, about ${m(need / months)} a month into a separate account`);
      }
      const goals = (S.state.goals || []).filter(g => g.date && +g.date.slice(0, 4) <= st.toYear && +g.date.slice(0, 4) >= st.fromYear);
      if (goals.length) out.push(`Goals due: ${goals.map(g => esc(g.name)).join(', ')}`);
    }
    if (st.key === 'buy') {
      for (const ev of rm.events.filter(e => e.age && e.age >= st.from && e.age <= st.to)) {
        const t = ev.projection;
        const share = ev.at ? ev.at.payShare : 0;   // all loan payments that year, against take-home then
        out.push(`${esc(ev.e.name)} at ${ev.age}: ${m(t.cashOut)} down and fees, then ${m(ev.payment)} a month for ${yearsWord(t.loan ? t.loan.years : 0)} (loans ${pct(share, 0)} of take-home then)${ev.e.kind === 'home' && +ev.e.rent > 0 ? `, replacing ${m(ev.e.rent)} rent` : ''}`);
      }
      out.push('Keep the emergency fund untouched; refill it before investing again');
    }
    if (st.key === 'grow') {
      const raise = +(S.state.settings || {}).raiseSavePct || 0;
      out.push(raise > 0 ? `Save ${pct(raise, 0)} of every raise (set on the Plan tab)` : 'Save at least half of every raise (set it on the Plan tab)');
      if (rm.fi.coast) out.push(`Keep investing until ${rm.fi.coast}: after that, retirement is covered even if you stop adding`);
    }
    if (st.key === 'free') {
      if (rm.fi.half) out.push(`From ${rm.fi.half}: part-time, a sabbatical or a lower-paid job you like is affordable`);
      if (rm.fi.full) out.push(`From ${rm.fi.full}: savings of ${compact(rm.fi.fiNumber, true)} cover ${pm(rm.retireSpend)} a month; work is a choice`);
    }
    if (st.key === 'retire') {
      out.push(`Spend about ${pm(rm.retireSpend)} a month (set on the Future tab)`);
      out.push(rm.shortfallAge ? `Savings run short at ${rm.shortfallAge}: retire later, save more, or plan to spend less` : `Savings last past ${rm.end}`);
    }
    return out;
  }

  // A Jarvis plan exactly as Jarvis gives its breakdown: costs, the set-aside table, each
  // person's part and "What this means", in the same order and with the same figures.
  function breakdownView(p) {
    const b = p.breakdown;
    const tight = p.tightest && p.tightest.month ? new Date(`${p.tightest.month}-15T12:00:00`).toLocaleDateString('en', { month: 'long', year: 'numeric' }) : null;
    // Jarvis' lines: "Heading:" starts a section, indented lines are its items, the rest is a note.
    const intro = [], sections = [];
    for (const t of b.lines) {
      if (/^\s/.test(t) && sections.length) sections[sections.length - 1].items.push(t.trim());
      else if (/:$/.test(t)) sections.push({ title: t.slice(0, -1), items: [] });
      else intro.push(t);
    }
    const lines = intro.map(t => `<p class="small muted bd-intro">${esc(t)}</p>`).concat(sections.map(x => `<section><h4>${esc(x.title)}</h4>
      <ul class="plain bd-list">${x.items.map(t => `<li${/^Total\b/.test(t) ? ' class="bd-total"' : ''}>${esc(t)}</li>`).join('')}</ul></section>`));
    const table = tb => `<h4>${esc(tb.title)}</h4><p class="small muted">${esc(tb.note)}</p>
      <div class="table-wrap"><table class="bd-table"><thead><tr>${tb.cols.map(([k, h]) => `<th${k === 'label' ? '' : ' class="n"'}>${esc(h)}</th>`).join('')}</tr></thead>
      <tbody>${tb.rows.map(r => `<tr${r.label === 'Total' ? ' class="bd-sum"' : r.label === tight ? ' class="hl"' : ''}>${tb.cols.map(([k]) => k === 'label' ? `<td>${esc(r.label)}</td>` : `<td class="n ${r[k] < 0 ? 'neg' : ''}">${m(r[k])}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`;
    return `<p class="bd-title">${esc(b.title)}</p>
      <div class="bd-costs">${lines.join('')}</div>
      ${table(b.table)}
      ${b.people ? table(b.people) : ''}
      <h4>What this means</h4><ul class="bd-means">${b.means.map(t => `<li>${esc(t.replace(/^\s*-\s*/, ''))}</li>`).join('')}</ul>
      <h4>Free to save and the set-aside pot</h4>
      <div class="chart-box short"><canvas id="ch-jarvis" aria-label="Free to save each month and the set-aside pot"></canvas></div>`;
  }

  // A/B: two Jarvis plans side by side over the months they share, from the published rows.
  function planPair(plans) {
    const a = plans.find(p => p.name === S.cmpA) || plans[0];
    const b = plans.find(p => p.name === S.cmpB && p !== a) || plans.find(p => p !== a);
    const months = a.rows.map(r => r.month).filter(mo => b.rows.some(r => r.month === mo));
    const pick = p => months.map(mo => p.rows.find(r => r.month === mo));
    return { a, b, months, ra: pick(a), rb: pick(b) };
  }
  function compareView(plans) {
    const { a, b, months, ra, rb } = planPair(plans);
    const short = mo => new Date(`${mo}-15T12:00:00`).toLocaleDateString('en', { month: 'short', year: '2-digit' });
    const opts = sel => plans.map(p => `<option${p === sel ? ' selected' : ''}>${esc(p.name)}</option>`).join('');
    const pickers = `<div class="cmp-pick"><label><span class="small muted">A</span> <select data-cmp="A" aria-label="Plan A">${opts(a)}</select></label>
      <span class="muted">vs</span><label><span class="small muted">B</span> <select data-cmp="B" aria-label="Plan B">${opts(b)}</select></label></div>`;
    if (!months.length) return pickers + `<p class="muted">These two plans have no months in common. Ask Jarvis to compare them, it lines them up over the same period.</p>`;
    const sum = (rs, k) => rs.reduce((t, r) => t + (+r[k] || 0), 0);
    const low = rs => rs.reduce((x, r) => (r.free < x.free ? r : x), rs[0]);
    const shortM = rs => rs.filter(r => r.free < 0 || (r.per || []).some(q => q.free < 0)).length;
    const names = (a.names || []).length > 1 && (b.names || []).length > 1 ? a.names : [];
    const lowP = (rs, i) => Math.min(...rs.map(r => (r.per && r.per[i] ? r.per[i].free : Infinity)));
    const facts = [
      ['Take-home', sum(ra, 'pay'), sum(rb, 'pay')],
      ['Monthly costs', sum(ra, 'spend'), sum(rb, 'spend'), 1],
      ['One-offs', sum(ra, 'due'), sum(rb, 'due'), 1],
      ['Free to save', sum(ra, 'free'), sum(rb, 'free')],
      ...names.map((n, i) => [`${n}: lowest free month`, lowP(ra, i), lowP(rb, i)])
    ];
    const la = low(ra), lb = low(rb), sa = shortM(ra), sb = shortM(rb);
    const d = (x, y, cost) => { const v = y - x, good = cost ? v < 0 : v > 0; return `<td class="n ${v && good ? 'pos' : v ? 'neg' : ''}">${v > 0 ? '+' : ''}${m(v)}</td>`; };
    const diff = sum(rb, 'free') - sum(ra, 'free');
    let ca = 0, cb = 0;
    const rows = ra.map((x, i) => { ca += x.free; cb += rb[i].free; return `<tr><td>${short(x.month)}</td><td class="n ${x.free < 0 ? 'neg' : ''}">${m(x.free)}</td><td class="n ${rb[i].free < 0 ? 'neg' : ''}">${m(rb[i].free)}</td>${d(x.free, rb[i].free)}<td class="n">${m(ca)}</td><td class="n">${m(cb)}</td></tr>`; }).join('');
    return `${pickers}
      <p class="small muted">${short(months[0])} to ${short(months[months.length - 1])}, the months both plans cover. Savings so far adds up free money from ${short(months[0])}.</p>
      <p class="cmp-short">${diff === 0 ? 'Both leave the same to save.' : `<strong>${esc(diff > 0 ? b.name : a.name)}</strong> leaves ${m(Math.abs(diff))} more to save over these ${months.length} months.`}${sa !== sb ? ` Someone is short in ${sa} month${sa === 1 ? '' : 's'} with ${esc(a.name)} and ${sb} with ${esc(b.name)}.` : ''}</p>
      <div class="table-wrap"><table class="bd-table cmp-facts"><thead><tr><th></th><th class="n">${esc(a.name)}</th><th class="n">${esc(b.name)}</th><th class="n">B − A</th></tr></thead><tbody>
        ${facts.map(([l, x, y, cost]) => `<tr><td>${esc(l)}</td><td class="n ${x < 0 ? 'neg' : ''}">${m(x)}</td><td class="n ${y < 0 ? 'neg' : ''}">${m(y)}</td>${d(x, y, cost)}</tr>`).join('')}
        <tr><td>Tightest month</td><td class="n">${short(la.month)}, ${m(la.free)}</td><td class="n">${short(lb.month)}, ${m(lb.free)}</td>${d(la.free, lb.free)}</tr>
        <tr><td>Months someone is short</td><td class="n">${sa}</td><td class="n">${sb}</td><td class="n">${sb - sa > 0 ? '+' : ''}${sb - sa}</td></tr>
      </tbody></table></div>
      <h4>Savings so far</h4>
      <div class="chart-box short"><canvas id="ch-jarvis-cmp" aria-label="Savings so far with each plan"></canvas></div>
      <h4>Month by month</h4>
      <div class="table-wrap"><table class="bd-table"><thead><tr><th>Month</th><th class="n">${esc(a.name)}: free</th><th class="n">${esc(b.name)}: free</th><th class="n">B − A</th><th class="n">${esc(a.name)}: so far</th><th class="n">${esc(b.name)}: so far</th></tr></thead><tbody>${rows}</tbody></table></div>
      <p class="small muted">Ask Jarvis to "copy the plan and change the copy" to try another version, then "compare" them.</p>`;
  }

  V.roadmap = {
    render() {
      ensureEvents();
      const plans = (S.state.jarvisPlans && S.state.jarvisPlans.plans) || [];
      return `
        <div class="page-head"><span class="eyebrow">In today's money</span><h1>Roadmap</h1>
          <p>What to do at each stage of life, worked out from your pay, spending, savings and the purchases you plan. Ages are ${couple() ? esc(N(0)) + "'s" : 'yours'}.</p></div>
        ${slot('stats', 'kpis')}
        <div class="card"><div class="card-head"><h2>Net worth over time</h2><p>Check-ins so far, then the plan with your purchases. Homes and cars count at their value, less the loan.</p></div>
          <div class="chart-box tall"><canvas id="ch-roadmap" aria-label="Net worth by year, with life stages"></canvas></div>
          ${slot('stageKey', 'legend')}</div>
        <section class="stack"><h2 class="section-title">Stages</h2>${slot('stages')}</section>
        <div class="card"><div class="card-head"><h2>Big purchases</h2><p>Leave the age blank to use the earliest comfortable one.</p></div>
          ${slot('events', 'table-wrap')}
          <div class="actions"><button type="button" class="btn" data-action="ev-add" data-kind="home">Add a home</button><button type="button" class="btn" data-action="ev-add" data-kind="car">Add a car</button></div>
          <p class="small muted">Comfortable means: after the down payment and fees the emergency fund is still whole, all loan payments together stay under 30% of take-home for a home (15% for a car), and savings don't drop below half the emergency fund in the five years after.</p></div>
        <div class="card"><div class="card-head"><h2>Plans from Jarvis</h2><p>${plans.length ? `Updated ${esc(new Date(S.state.jarvisPlans.publishedAt).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' }))}. Change them by asking Jarvis.` : 'Month by month'}</p></div>
          ${slot('jarvis')}</div>`;
    },
    slots: {
      stats({ rm }) {
        const tile = (label, value, sub) => `<div class="kpi"><span class="label">${label}</span><span class="value">${value}</span><span class="sub">${sub}</span></div>`;
        const now = rm.rows[0];
        const at = rm.rows.find(r => r.age === rm.a0 + 10) || rm.rows[rm.rows.length - 1];
        const age = a => (a ? `Age ${a}` : 'Not before retiring');
        const yr = a => (a ? `In ${rm.startYear + a - rm.a0}` : '');
        return [
          tile('Net worth now', compact(now.netWorth, true), `${compact(at.netWorth, true)} at ${at.age}`),
          tile('Coast to retirement', age(rm.fi.coast), rm.fi.coast ? `${yr(rm.fi.coast)}; no more saving needed for ${rm.retireAge}` : 'Keep saving'),
          tile('Half independent', age(rm.fi.half), rm.fi.half ? `${yr(rm.fi.half)}; part-time works` : `Needs ${compact(rm.fi.fiNumber / 2, true)}`),
          tile('Work optional', age(rm.fi.full), `${compact(rm.fi.fiNumber, true)}: ${Math.round(1 / rm.swr)}× a year's spending`)
        ].join('');
      },
      stageKey({ rm }) {
        return rm.stages.map(s => `<span><i class="swatch" style="background:var(${STAGE[s.key].color})"></i>${STAGE[s.key].name} ${s.from}–${s.to}</span>`).join('');
      },
      stages({ rm }) {
        const chip = st => ({ fits: '<span class="chip good">Fits</span>', early: '<span class="chip warning">Earlier than comfortable</span>', tight: '<span class="chip warning">Tight</span>' }[st] || '');
        return `<ol class="stages">${rm.stages.map(s => `
          <li class="stage" style="--stage:var(${STAGE[s.key].color})">
            <div class="stage-when"><span class="stage-ages">${s.from === s.to ? s.from : `${s.from}–${s.to}`}</span><span class="small muted">${s.fromYear}${s.toYear !== s.fromYear ? `–${s.toYear}` : ''}</span>
              <span class="small num">${compact(s.worthStart, true)} → ${compact(s.worthEnd, true)}</span></div>
            <div class="stage-body"><h3>${STAGE[s.key].name}</h3><p class="muted">${STAGE[s.key].line}</p>
              <ul class="stage-do">${stageActions(s, rm).map(a => `<li>${a}</li>`).join('')}</ul>
              ${s.milestones.length ? `<ul class="stage-ms">${s.milestones.map(x => `<li><span class="ms-age">${x.age}</span> <strong>${esc(x.title)}</strong>${x.status ? ' ' + chip(x.status) : ''}${x.detail ? `<span class="small muted"> ${esc(x.detail)}</span>` : ''}${x.event && x.status === 'early' ? `<span class="small"> Comfortable from ${x.event.earliest}.</span>` : ''}</li>`).join('')}</ul>` : ''}
            </div></li>`).join('')}</ol>`;
      },
      events({ rm }) {
        const evs = S.state.lifeEvents || [];
        if (!evs.length) return '<p class="muted small">No big purchases planned.</p>';
        const info = id => rm.events.find(x => x.e.id === id);
        const why = c => (!c || c.ok ? '' : c.reasons.map(r => r.code === 'cash' ? `${m(r.short)} short of down payment + emergency fund` : r.code === 'payment' ? `payments ${pct(r.share, 0)} of take-home (over ${pct(r.cap, 0)})` : 'savings run thin after').join('; '));
        const cell = (e, f, o = {}) => `<td class="n"><div class="affix">${o.prefix ? `<span>${o.prefix}</span>` : ''}<input aria-label="${o.label}" class="num" type="number" min="0" step="${o.step || 'any'}" value="${o.value != null ? o.value : e[f] == null ? '' : e[f]}" ${o.ph ? `placeholder="${o.ph}"` : ''} data-list="lifeEvents" data-id="${e.id}" data-field="${f}" data-kind="${o.kind || 'num'}">${o.suffix ? `<span>${o.suffix}</span>` : ''}</div></td>`;
        return `<table class="events"><thead><tr><th>What</th><th class="n">Price</th><th class="n">Down</th><th class="n">Loan</th><th class="n">Rate</th><th class="n">Rent it replaces</th><th class="n">At age</th><th>Comfortable</th><th></th></tr></thead><tbody>
          ${evs.map(e => { const x = info(e.id); return `<tr>
            <td><input aria-label="Name" value="${esc(e.name)}" data-list="lifeEvents" data-id="${e.id}" data-field="name"></td>
            ${cell(e, 'price', { label: 'Price', prefix: sym(), step: 10000 })}
            ${cell(e, 'downPct', { label: 'Down payment', suffix: '%', kind: 'pct', value: +((+e.downPct || 0) * 100).toFixed(1) })}
            ${cell(e, 'years', { label: 'Loan years', suffix: 'yr', step: 1 })}
            ${cell(e, 'rate', { label: 'Interest rate', suffix: '%', kind: 'pct', value: +((+e.rate || 0) * 100).toFixed(2) })}
            ${e.kind === 'home' ? cell(e, 'rent', { label: 'Monthly rent it replaces', prefix: sym(), step: 500 }) : '<td></td>'}
            ${cell(e, 'age', { label: 'Age to buy', step: 1, value: e.age || '', ph: x && x.earliest ? String(x.earliest) : '—' })}
            <td class="small">${!x ? '' : x.earliest ? `From ${x.earliest}${x.chosen && x.at && !x.at.ok ? `<br><span class="warn-ink">At ${x.chosen}: ${why(x.at)}</span>` : ''}` : `<span class="warn-ink">Not within 35 years${x.now ? `: ${why(x.now)}` : ''}</span>`}</td>
            <td><button type="button" class="icon-btn" aria-label="Remove ${esc(e.name)}" data-action="ev-del" data-id="${e.id}">×</button></td></tr>`; }).join('')}
          </tbody></table>`;
      },
      jarvis() {
        const jp = S.state.jarvisPlans;
        const plans = ((jp && jp.plans) || []).filter(p => p && !p.error && p.rows);
        if (!plans.length) return `<p class="muted">No plans yet. Ask Jarvis for one, for example <em>"make a plan: March 2027 laptop 60000, June Japan trip 80000"</em>, and it shows up here with the set-aside for each month.</p>`;
        const cur = plans.find(p => p.name === S.jarvisPlan) || plans[0];
        const short = mo => new Date(`${mo}-15T12:00:00`).toLocaleDateString('en', { month: 'short', year: '2-digit' });
        const two = (cur.names || []).length > 1;
        const cmp = plans.length > 1 && S.jarvisPlan === '\__ab_compare__';
        const head = `${plans.length > 1 ? `<div class="seg jp-seg" role="group" aria-label="Plan">${plans.map(p => `<button type="button" data-action="jarvis-plan" data-name="${esc(p.name)}" class="${!cmp && p === cur ? 'on' : ''}" aria-pressed="${!cmp && p === cur}">${esc(p.name)}</button>`).join('')}<button type="button" data-action="jarvis-plan" data-name="\__ab_compare__" class="${cmp ? 'on' : ''}" aria-pressed="${cmp}">Compare A/B</button></div>` : `<h3>${esc(cur.name)}</h3>`}`;
        if (cmp) return head + compareView(plans);
        const facts = [`${short(cur.from)} to ${short(cur.to)}`, cur.pay ? `pay: ${esc(cur.pay)}` : 'pay as in Surplus', cur.aside === 'level' ? 'level set-aside' : 'set-aside in equal parts',
          two && cur.split ? `shared costs split ${cur.split === 'equal' ? 'equally' : 'by take-home'}` : ''].filter(Boolean).join(' · ');
        const once = (cur.once || []).map(x => `<li><span class="num">${short(x.month)}</span> ${esc(x.what)} ${m(x.amount)}${two && x.owner !== 'joint' ? ` <span class="muted">(${esc(cur.names[x.owner === 'b' ? 1 : 0])})</span>` : ''}</li>`).join('');
        const monthly = (cur.monthly || []).map(x => `<li>${esc(x.what)} ${m(x.amount)} a month${x.from ? ` from ${short(x.from)}` : ''}${x.until ? ` until ${short(x.until)}` : ''}</li>`).join('');
        if (cur.breakdown) return head + breakdownView(cur);
        const rows = cur.rows.map(r => `<tr${r.month === cur.tightest.month ? ' class="hl"' : ''}><td>${short(r.month)}</td><td class="n">${m(r.pay)}</td><td class="n">${m(r.spend)}</td><td class="n">${m(r.aside)}</td><td class="n">${r.due ? m(r.due) : '–'}</td><td class="n">${m(r.pot)}</td><td class="n ${r.free < 0 ? 'neg' : ''}">${m(r.free)}</td><td class="n">${m(r.saved)}</td>
          ${two ? r.per.map(q => `<td class="n">${m(q.aside)}</td><td class="n ${q.free < 0 ? 'neg' : ''}">${m(q.free)}</td>`).join('') : ''}</tr>`).join('');
        return `${head}<p class="small muted">${facts}</p>
          <div class="grid g2">${once ? `<div><h4>One-offs</h4><ul class="plain">${once}</ul></div>` : ''}${monthly ? `<div><h4>Every month</h4><ul class="plain">${monthly}</ul></div>` : ''}</div>
          <div class="chart-box short"><canvas id="ch-jarvis" aria-label="Free to save each month and the set-aside pot"></canvas></div>
          <div class="table-wrap"><table><thead><tr><th>Month</th><th class="n">Take-home</th><th class="n">Monthly costs</th><th class="n">Set aside</th><th class="n">One-offs paid</th><th class="n">Pot</th><th class="n">Free</th><th class="n">Saved so far</th>
            ${two ? cur.names.map(n => `<th class="n">${esc(n)}: set aside</th><th class="n">${esc(n)}: free</th>`).join('') : ''}</tr></thead><tbody>${rows}</tbody></table></div>
          <p class="small muted">Tightest month: ${short(cur.tightest.month)}, ${m(cur.tightest.free)} free. Set aside means moving that amount into a separate account and paying the one-offs from it.${(cur.outside || []).length ? ` Outside this period: ${cur.outside.map(esc).join(', ')}.` : ''}</p>`;
      }
    },
    charts({ rm }) {
      const rows = rm.rows.filter(r => r.age <= Math.min(rm.end, rm.retireAge + 15));
      const snaps = (S.state.snapshots || []).filter(s => s.date && isFinite(s.netWorth));
      const byYear = new Map();
      for (const s of snaps) byYear.set(+s.date.slice(0, 4), s.netWorth);   // last check-in of each year
      const firstYear = Math.min(rm.startYear, ...byYear.keys());
      const labels = [];
      for (let y = firstYear; y <= rows[rows.length - 1].year; y++) labels.push(y);
      const proj = labels.map(y => { const r = rows.find(x => x.year === y); return r ? r.netWorth : null; });
      const actual = labels.map(y => (byYear.has(y) && y <= rm.startYear ? byYear.get(y) : null));
      const s1 = cssVar('--s1');
      const ageAt = y => rm.a0 + (y - rm.startYear);
      drawChart('ch-roadmap', {
        type: 'line',
        data: {
          labels,
          datasets: [
            { label: 'Projected', data: proj, borderColor: s1, backgroundColor: hexA(s1, 0.08), fill: true, borderWidth: 2, pointRadius: 0, pointHoverRadius: 4, tension: 0.2 },
            { label: 'Check-ins', data: actual, borderColor: cssVar('--heading'), backgroundColor: cssVar('--heading'), showLine: false, pointRadius: 4, pointHoverRadius: 6 }
          ]
        },
        options: {
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: { grid: { display: false }, ticks: { maxTicksLimit: innerWidth < 600 ? 5 : 12, maxRotation: 0, callback(v) { const y = this.getLabelForValue(v); return `${y} · ${ageAt(y)}`; } } },
            y: { grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { callback: v => compact(v) } }
          },
          plugins: {
            legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } },
            tooltip: { callbacks: { title: i => `${i[0].label} · ${ageLabel().toLowerCase()} ${ageAt(+i[0].label)}`, label: c => (c.raw == null ? null : `${c.dataset.label}: ${m(c.raw)}`) } },
            stageBands: { bands: rm.stages.map(s => ({ from: s.fromYear, to: s.toYear, color: cssVar(STAGE[s.key].color), label: STAGE[s.key].name })),
              marks: rm.milestones.filter(x => ['home', 'car', 'full', 'half'].includes(x.kind)).map(x => ({ year: x.year, label: x.title })) }
          }
        }
      });
      const jp = S.state.jarvisPlans;
      const plans = ((jp && jp.plans) || []).filter(p => p && !p.error && p.rows);
      if (plans.length > 1 && S.jarvisPlan === '\__ab_compare__') {
        const { a, b, months, ra, rb } = planPair(plans);
        if (!months.length) return;
        const run = rs => { let t = 0; return rs.map(r => (t += r.free)); };
        drawChart('ch-jarvis-cmp', {
          type: 'line',
          data: {
            labels: months.map(mo => new Date(`${mo}-15T12:00:00`).toLocaleDateString('en', { month: 'short' })),
            datasets: [
              { label: `A: ${a.name}`, data: run(ra), borderColor: s1, backgroundColor: s1, borderWidth: 2, pointRadius: 0, tension: 0.2 },
              { label: `B: ${b.name}`, data: run(rb), borderColor: cssVar('--s2'), backgroundColor: cssVar('--s2'), borderWidth: 2, borderDash: [6, 4], pointRadius: 0, tension: 0.2 }
            ]
          },
          options: {
            interaction: { mode: 'index', intersect: false },
            scales: { x: { grid: { display: false } }, y: { grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { callback: v => compact(v) } } },
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${m(c.raw)}` } } }
          }
        });
        return;
      }
      const cur = plans.find(p => p.name === S.jarvisPlan) || plans[0];
      if (cur) {
        drawChart('ch-jarvis', {
          type: 'bar',
          data: {
            labels: cur.rows.map(r => new Date(`${r.month}-15T12:00:00`).toLocaleDateString('en', { month: 'short' })),
            datasets: [
              { type: 'bar', label: 'Free to save', data: cur.rows.map(r => r.free), backgroundColor: cur.rows.map(r => (r.free < 0 ? cssVar('--critical') : hexA(s1, 0.75))), borderRadius: 3, order: 2 },
              { type: 'line', label: 'Set-aside pot', data: cur.rows.map(r => r.pot), borderColor: cssVar('--s2'), backgroundColor: cssVar('--s2'), borderWidth: 2, pointRadius: 0, tension: 0.2, order: 1 }
            ]
          },
          options: {
            interaction: { mode: 'index', intersect: false },
            scales: { x: { grid: { display: false } }, y: { grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { callback: v => compact(v) } } },
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${m(c.raw)}` } } }
          }
        });
      }
    }
  };

  /* ---------- Spend: quick log + receipts ---------- */
  const daysData = () => {
    const t = todayISO();
    const mo = S.daysBack ? FP.addMonths(t, -1) : t.slice(0, 7);
    return FP.dailySpending(S.state, mo, t);
  };
  const BY_KEY = 'surplus-paid-by';
  const getBy = () => { try { return localStorage.getItem(BY_KEY) === 'b' && couple() ? 'b' : 'a'; } catch (e) { return 'a'; } };
  const setBy = v => { try { localStorage.setItem(BY_KEY, v); } catch (e) { /* storage blocked */ } };
  const itemName = id => { const e = S.state.expenses.find(x => x.id === id); return e ? e.name : 'Uncategorised'; };
  const todayISO = () => FP.localParts().date;

  function quickPreview(text) {
    const q = FP.parseQuick(text, { expenses: S.state.expenses, names: couple() ? FP.person(S.state).names : [], by: getBy(), today: todayISO() });
    if (S.qCategory) q.expenseId = S.qCategory;
    return q;
  }

  V.spend = {
    render() {
      const sm = FP.monthSummary(S.state, null, todayISO());
      const recentIds = [];
      for (const t of (S.state.transactions || []).slice().reverse()) {
        if (t.expenseId && !recentIds.includes(t.expenseId)) recentIds.push(t.expenseId);
        if (recentIds.length >= 6) break;
      }
      const chipIds = recentIds.concat(S.state.expenses.filter(e => e.type !== 'essential' || /grocer|transport|market/i.test(e.name)).map(e => e.id))
        .filter((id, i, a) => a.indexOf(id) === i && S.state.expenses.some(e => e.id === id)).slice(0, 8);
      return `
        <div class="page-head"><span class="eyebrow">${esc(fmtMonth(sm.month))} · ${sm.daysLeft} days left</span><h1>Spend</h1>
          <p>Log spending in a few keystrokes or snap a receipt. Each entry counts against that budget item's monthly target.</p></div>
        <div class="grid g-side">
            <form class="card log-card" id="quick" autocomplete="off"><div class="card-head"><h2>Log spending</h2><p>Enter to save</p></div>
            <div class="quick-row"><label class="sr-only" for="q-text">What did you spend?</label>
              <input id="q-text" class="quick-input" placeholder="12.50 grab home · fairprice 84 · 45 dinner yesterday" enterkeyhint="done">
              <button type="submit" class="primary">Add</button></div>
            <div id="q-preview" class="q-preview small muted">Type an amount and a word or two. ${couple() ? `Add a name (“@${esc(N(1))}”) to log for them.` : ''}</div>
            <div class="chips" role="group" aria-label="Budget items">${chipIds.map(id => `<button type="button" class="chip-btn${S.qCategory === id ? ' on' : ''}" data-action="q-chip" data-id="${id}">${esc(itemName(id))}</button>`).join('')}</div>
            <div class="actions">
              ${couple() ? `<div class="seg" role="radiogroup" aria-label="Paid by">${[0, 1].map(i => `<label><input type="radio" name="q-by" value="${i ? 'b' : 'a'}" ${getBy() === (i ? 'b' : 'a') ? 'checked' : ''}><span>${esc(N(i))}</span></label>`).join('')}</div>` : ''}
              <label class="btn scan-btn" for="r-file" tabindex="0" role="button" data-keyclick="r-file">Scan receipt</label>
              <input id="r-file" type="file" accept="image/*" capture="environment" hidden>
            </div>
            <div id="r-panel" hidden></div>
          </form>
          <section class="stack" aria-label="This month">${slot('month', 'kpis')}</section>
        </div>
        <div class="card"><div class="card-head"><h2>Day by day</h2>
            <div class="seg small-seg" role="group" aria-label="Which month">${[[0, 'This month'], [1, 'Last month']].map(([k, l]) => `<button type="button" data-action="days-month" data-k="${k}" class="${(S.daysBack || 0) === k ? 'on' : ''}" aria-pressed="${(S.daysBack || 0) === k}">${l}</button>`).join('')}</div></div>
          ${slot('daysNote')}
          <div class="chart-box"><canvas id="ch-days" aria-label="Spending per day, by type, with the daily budget and running total"></canvas></div></div>
        <div class="grid g-side">
          <div class="stack">
            <div class="card"><div class="card-head"><h2>Recent</h2><p>${sm.count} this month</p></div>${slot('recent', 'table-wrap')}</div>
          </div>
          <div class="stack">
            <div class="card"><div class="card-head"><h2>Against the plan</h2><p>Monthly target per budget item</p></div>${slot('items')}</div>
            <div class="card"><div class="card-head"><h2>Discord</h2>${slot('syncChip', '', 'span')}</div>${slot('discord')}</div>
          </div>
        </div>`;
    },
    charts() {
      const ds = daysData();
      const lbl = ds.days.map(d => String(d.day));
      const col = { essential: cssVar('--s2'), lifestyle: cssVar('--s3'), flexible: cssVar('--s7') };
      drawChart('ch-days', {
        type: 'bar',
        data: { labels: lbl, datasets: [
          ...['essential', 'lifestyle', 'flexible'].map(k => ({ type: 'bar', label: FP.EXPENSE_TYPES[k].label, data: ds.days.map(d => (d.future ? null : d.byType[k] || null)), backgroundColor: col[k], stack: 'day', yAxisID: 'y', borderRadius: 2, maxBarThickness: 22, order: 2 })),
          { type: 'line', label: 'Daily budget', data: ds.days.map(() => Math.round(ds.perDay)), borderColor: cssVar('--ink-2') || '#888', borderWidth: 1.5, borderDash: [6, 5], pointRadius: 0, yAxisID: 'y', order: 1 },
          { type: 'line', label: 'Running total', data: ds.days.map(d => d.cumulative), borderColor: cssVar('--s1'), backgroundColor: cssVar('--s1'), borderWidth: 2, pointRadius: 0, tension: 0.2, yAxisID: 'y2', order: 0 },
          { type: 'line', label: 'Even pace', data: ds.days.map(d => d.pace), borderColor: hexA(cssVar('--s1'), 0.45), borderWidth: 1.5, borderDash: [3, 4], pointRadius: 0, yAxisID: 'y2', order: 0 }
        ] },
        options: {
          interaction: { mode: 'index', intersect: false },
          scales: {
            x: { stacked: true, grid: { display: false }, ticks: { maxTicksLimit: 16 }, title: { display: true, text: fmtMonth(ds.month) } },
            y: { stacked: true, grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { callback: v => compact(v) }, title: { display: true, text: 'Per day' } },
            y2: { position: 'right', grid: { display: false }, border: { display: false }, ticks: { callback: v => compact(v) }, title: { display: true, text: 'Month so far' }, min: 0 }
          },
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { title: i => fmtDay(ds.days[i[0].dataIndex].date), label: c => (c.raw == null ? null : `${c.dataset.label}: ${m(c.raw)}`) } } }
        }
      });
    },
    slots: {
      daysNote() {
        const ds = daysData();
        if (!ds.spent) return '<p class="small muted">Nothing logged in this month yet.</p>';
        return `<p class="small">Average <strong>${m(ds.average)}/day</strong> against a ${m(ds.perDay)} daily budget · ${ds.overDays} day${ds.overDays === 1 ? '' : 's'} over · ${ds.noSpendDays} no-spend day${ds.noSpendDays === 1 ? '' : 's'}${ds.biggest ? ` · biggest: ${esc(fmtDay(ds.biggest.date))}, ${m(ds.biggest.total)}` : ''}</p>`;
      },
      month() {
        const sm = FP.monthSummary(S.state, null, todayISO());
        const tile = (label, value, sub) => `<div class="kpi"><span class="label">${label}</span><span class="value">${value}</span><span class="sub">${sub}</span></div>`;
        const label = { good: 'On track', warning: 'Running hot', critical: 'Over target' }[sm.status];
        const tiles = [
          tile('Spent this month', m(sm.spent), `of ${m(sm.target)} target · <span class="chip ${sm.status}">${label}</span>`),
          tile('Left to spend', m(sm.left), sm.daysLeft ? `${m(sm.perDayLeft)} a day for ${sm.daysLeft} days` : 'Month closed'),
          tile('Where you should be', m(sm.expectedByNow), `${pct(sm.pace, 0)} of the month gone`),
          tile('On this pace', m(sm.projected), sm.projected > sm.target ? `<span class="chip critical">${m(sm.projected - sm.target)} over</span>` : `<span class="chip good">${m(sm.target - sm.projected)} under</span>`)
        ];
        if (couple()) tiles.push(tile(`Logged by ${esc(N(0))}`, m(sm.byPerson.a), `${esc(N(1))}: ${m(sm.byPerson.b)}`));
        const st = FP.streak(S.state, todayISO());
        tiles.push(tile('Logging streak', `${st} day${st === 1 ? '' : 's'}`, 'Days in a row with an entry'));
        return tiles.join('');
      },
      items() {
        const sm = FP.monthSummary(S.state, null, todayISO());
        const rows = sm.items.filter(x => x.target > 0 || x.spent > 0).sort((a, b) => (b.pct || 0) - (a.pct || 0));
        if (!rows.length) return '<p class="muted">Add budget items on the Budget page first.</p>';
        return `<ul class="meters">${rows.map(x => {
          const w = x.target ? Math.min(100, x.spent / x.target * 100) : 100;
          const pace = Math.min(100, sm.pace * 100);
          return `<li><div class="meter-head"><span>${esc(x.name)}${couple() && x.owner !== 'joint' ? ` <span class="small muted">${esc(x.owner === 'b' ? N(1) : N(0))}</span>` : ''}</span>
            <span class="num">${m(x.spent)} <span class="muted">/ ${m(x.target)}</span></span></div>
            <div class="meter ${x.status}" role="img" aria-label="${esc(x.name)}: ${m(x.spent)} of ${m(x.target)}"><span style="width:${w}%"></span><i style="left:${pace}%"></i></div></li>`;
        }).join('')}</ul><p class="small muted">The tick marks how far through the month you are. Flexible items use the plan's trimmed target.</p>`;
      },
      recent() {
        const all = (S.state.transactions || []).slice().sort((a, b) => (b.date + (b.createdAt || '')).localeCompare(a.date + (a.createdAt || '')));
        const tx = all.slice(0, S.showAllTx ? 100 : 8);
        if (!tx.length) return '<p class="muted">Nothing logged yet. Try “12.50 lunch”.</p>';
        const opts = id => `<option value="">Uncategorised</option>${S.state.expenses.map(e => `<option value="${e.id}" ${e.id === id ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}`;
        return `<table class="edit-table tx-table"><tbody>${tx.map(t => `<tr>
          <td class="tx-date small muted">${esc(fmtDay(t.date))}</td>
          <td><div class="tx-note">${esc(t.note || itemName(t.expenseId))}${t.source === 'receipt' ? ' <span class="small muted">receipt</span>' : t.source === 'discord' ? ' <span class="small muted">Discord</span>' : ''}${couple() ? ` <span class="small muted">· ${esc(t.by === 'b' ? N(1) : N(0))}</span>` : ''}</div>
            <select aria-label="Budget item" data-tx="${t.id}" data-tx-field="expenseId">${opts(t.expenseId)}</select></td>
          <td class="n">${m(t.amount, 2)}</td>
          <td class="del"><button class="ghost" data-action="del-tx" data-id="${t.id}" aria-label="Delete entry">✕</button></td></tr>`).join('')}</tbody></table>
          ${all.length > 8 ? `<div class="actions"><button type="button" class="ghost-link" data-action="tx-more">${S.showAllTx ? 'Show fewer' : `Show all ${Math.min(all.length, 100)}`}</button></div>` : ''}`;
      },
      syncChip() { return FP.syncState && FP.syncState.on ? '<span class="chip good">Synced</span>' : '<span class="chip">Not connected</span>'; },
      discord() {
        if (FP.syncState && FP.syncState.on && FP.syncState.bot) {
          const b = FP.syncState.bot;
          const people = new Set(b.people || []);
          const steps = [
            [b.discord === 'online', 'Bot is online', b.discord === 'online' ? `Signed in as ${esc(b.tag || 'your bot')}` : b.discord === 'not configured' ? 'Add DISCORD_TOKEN and DISCORD_APP_ID in Render → Environment, then redeploy.' : esc(b.error || 'Connecting…')],
            [(b.servers || []).length > 0, 'Bot is in your server', (b.servers || []).length ? esc(b.servers.join(', ')) : b.inviteUrl ? `<a href="${esc(b.inviteUrl)}" target="_blank" rel="noopener">Invite it to your server</a>` : 'Set DISCORD_APP_ID to get an invite link.'],
            [b.commands > 0, 'Slash commands registered', b.commands ? `${b.commands} commands` : esc(b.error || 'Registers when the bot joins your server.')],
            [b.channelSet, `#${esc(b.channelName || 'financial-obligations')} found`, b.channelSet ? `Reminders, alerts and receipts go there · times in ${esc(b.timezone)}` : `Create a text channel named <code>#${esc(b.channelName || 'financial-obligations')}</code> (private to you two), or run <code>/setup</code> in the one you want.`],
            [b.photos, 'Reads receipt photos posted there', b.photos ? 'Post a photo; OCR on the bot reads it (no AI)' : esc(b.photoHint || 'Waiting for the bot to connect.')],
            [b.hasPlan, 'Plan loaded', b.hasPlan ? `${b.goals} goals` : 'Syncs from this page automatically.'],
            [!b.couple || (people.has('a') && people.has('b')), b.couple ? 'Both partners linked' : 'You are linked', b.couple ? [0, 1].map(i => `${esc(N(i))}: ${people.has(i ? 'b' : 'a') ? 'done' : '<code>/iam</code>'}`).join(' · ') : (people.size ? 'done' : 'Run <code>/iam</code>')],
            [!(b.storage && (b.storage.persistent === false || (b.storage.supabase && !b.storage.supabase.ok && b.storage.supabase.error))), 'Data kept safe across deploys', b.storage && b.storage.persistent === false ? `<strong>Not on a disk: the next deploy erases it.</strong> ${esc(b.storage.warning)}` : b.storage && b.storage.supabase ? (b.storage.supabase.ok ? `In Supabase, with daily backups · last saved ${esc(b.storage.supabase.lastSaved ? new Date(b.storage.supabase.lastSaved).toLocaleTimeString() : 'at start')}` : `<strong>Supabase isn't saving:</strong> ${esc(b.storage.supabase.error || 'connecting…')}`) : b.storage && b.storage.persistent ? 'On the Render disk, with daily backups' : 'Saved on the bot, with daily backups'],
            [b.receipts, 'Receipt reading in Discord', b.receipts ? 'On' : 'Optional: add ANTHROPIC_API_KEY in Render.']
          ];
          return `<ol class="setup-list">${steps.map(([ok, title, detail]) => `<li class="${ok ? 'ok' : ''}"><span class="tick" aria-hidden="true">${ok ? '✓' : ''}</span><div><strong>${title}</strong><div class="small muted">${detail}</div></div></li>`).join('')}</ol>
            <p class="small muted">Phones and Discord share one log. Last sync ${esc(FP.syncState.last ? new Date(FP.syncState.last).toLocaleTimeString() : 'just now')}. <a href="/logout">Sign out of this device</a></p>`;
        }
        if (FP.syncState && FP.syncState.on) {
          return `<p class="small">This page is served by your Surplus Discord bot, so entries from <code>/spent</code> in Discord and from this page land in the same log. Last sync ${esc(FP.syncState.last ? new Date(FP.syncState.last).toLocaleTimeString() : 'just now')}.</p>`;
        }
        return `<p class="small">The Surplus Discord bot logs spending with <code>/spent</code>, warns you when a budget item hits 80% and 100%, nudges you at night when nothing was logged, and posts weekly and payday summaries. Setup steps are in <code>bot/README.md</code>.</p>
          <p class="small muted">If the bot hosts this app, everything syncs by itself. Otherwise move data by file:</p>
          <div class="actions"><button type="button" data-action="file-for-bot">Download file for the bot</button>
            <label class="btn" for="merge-file">Merge a file from the bot</label><input id="merge-file" type="file" accept=".json,application/json" hidden></div>
          <p class="small muted">Upload the downloaded file with <code>/sync</code>; <code>/export</code> sends one back to merge here.</p>`;
      }
    }
  };

  function fmtDay(iso) {
    const t = todayISO();
    if (iso === t) return 'Today';
    if (iso === FP.shiftDate(t, -1)) return 'Yesterday';
    const [y, mo, d] = String(iso).split('-').map(Number);
    return y ? new Date(y, mo - 1, d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : esc(iso);
  }

  async function saveFile(filename, text) {
    try {
      const dl = window.claude && window.claude.use ? await window.claude.use('downloads') : null;
      if (dl) { await dl.save({ filename, data: text }); return true; }
    } catch (e) {
      if (e && e.code === 'declined') return false;
    }
    try {
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
      link.download = filename;
      document.body.appendChild(link); link.click(); link.remove();
      return true;
    } catch (e) { toast('Saving files is blocked here; use Copy backup on the Monitor page.'); return false; }
  }

  /* receipt reading: Claude (inside claude.ai) -> the bot's server -> on-device OCR */
  async function readReceipt(file, onStatus) {
    const prompt = FP.receiptPrompt(S.state.expenses, FP.RULES[J()].currency);
    try {
      const sample = window.claude && window.claude.use ? await window.claude.use('sample') : null;
      const lim = sample ? await sample.limits().catch(() => null) : null;
      if (sample && lim && lim.images) {
        onStatus('Claude is reading the receipt…');
        const r = await sample.json(prompt, { images: [file] });
        if (r && typeof r === 'object') return Object.assign({ via: 'Claude' }, r);
      }
    } catch (e) {
      if (e && (e.code === 'rate_limited' || e.code === 'refused' || e.code === 'image_rejected')) onStatus('Claude could not read it; trying on-device reading…');
    }
    if (FP.syncState && FP.syncState.on) {
      try {
        onStatus('Reading the receipt…');
        const r = await FP.syncReceipt(file, prompt);
        if (r) return Object.assign({ via: 'Claude (bot server)' }, r);
      } catch (e) { /* server has no API key; fall through */ }
    }
    try {
      onStatus('Reading the receipt on this device (first time takes a moment)…');
      if (!window.Tesseract) await loadScript('https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js');
      const { data } = await window.Tesseract.recognize(file, 'eng');
      const r = FP.parseReceiptText(data.text, { dayFirst: J() !== 'US' });
      const c = FP.categorize(`${r.merchant} ${data.text.slice(0, 400)}`, S.state.expenses);
      return Object.assign({ via: 'on-device OCR', expenseId: c ? c.id : null }, r);
    } catch (e) {
      return { via: null };
    }
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = () => reject(new Error('blocked'));
      document.head.appendChild(s);
    });
  }

  async function handleReceipt(file) {
    const panel = document.getElementById('r-panel');
    if (!panel || !file) return;
    const url = URL.createObjectURL(file);
    panel.hidden = false;
    panel.innerHTML = `<div class="receipt"><img src="${url}" alt="Receipt photo"><p class="small muted" id="r-status">Reading…</p></div>`;
    const status = t => { const el = document.getElementById('r-status'); if (el) el.textContent = t; };
    const r = await readReceipt(file, status);
    const opts = `<option value="">Uncategorised</option>${S.state.expenses.map(e => `<option value="${e.id}" ${e.id === r.expenseId ? 'selected' : ''}>${esc(e.name)}</option>`).join('')}`;
    const ok = r.via && r.total;
    panel.innerHTML = `<div class="receipt"><img src="${url}" alt="Receipt photo">
      <div class="stack"><p class="small ${ok ? '' : 'muted'}">${ok ? `Read by ${esc(r.via)}. Check and save.` : 'Could not read this receipt automatically. Fill in the amount.'}</p>
      <div class="form">
        <div class="field"><label for="r-merchant">Merchant</label><input id="r-merchant" value="${esc(r.merchant || '')}"></div>
        <div class="field"><label for="r-amount">Total</label><div class="affix"><span>${sym()}</span><input id="r-amount" class="num" type="number" step="0.01" min="0" value="${r.total || ''}"></div></div>
        <div class="field"><label for="r-date">Date</label><input id="r-date" type="date" value="${esc(/^\d{4}-\d\d-\d\d$/.test(r.date || '') ? r.date : todayISO())}"></div>
        <div class="field"><label for="r-item">Budget item</label><select id="r-item">${opts}</select></div>
      </div>
      <div class="actions"><button type="button" class="primary" data-action="r-save">Save entry</button><button type="button" data-action="r-cancel">Discard</button></div></div></div>`;
  }

  /* ---------- Goals ---------- */
  function fmtMonthLong(month) {
    const [y, mo] = String(month || '').split('-').map(Number);
    return y ? new Date(y, mo - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' }) : 'no date';
  }

  function goalCard(gs, g, i, n) {
    const statusText = gs.done ? 'Reached' : gs.overdue ? 'Past its date' : gs.onTrack ? 'On track' : gs.fundedMonthly > 0 ? 'Behind' : 'Not funded';
    const pace = gs.done
      ? `You've saved ${m(gs.saved)} of ${m(gs.target)}.`
      : !gs.monthsLeft
        ? `Add a target month to see how much to set aside.`
        : `Needs <strong>${m(gs.requiredMonthly)}/month</strong> until ${esc(fmtMonthLong(g.date))}. The plan sets aside ${m(gs.fundedMonthly)}/month` +
          (gs.onTrack ? '.' : gs.projectedMonth ? `, which gets there around ${esc(fmtMonthLong(gs.projectedMonth))}.` : '.');
    const adds = (S.state.goalTx || []).filter(t => t.goalId === g.id).slice(-3).reverse();
    return `<article class="goal card">
      <div class="goal-head">
        <input class="goal-name" aria-label="Goal name" value="${esc(g.name)}" data-goal="${g.id}" data-goal-field="name">
        ${couple() ? `<span class="owner-tag">${esc(g.owner === 'a' ? N(0) : g.owner === 'b' ? N(1) : 'Shared')}</span>` : ''}
        <span class="imp imp-${esc(g.importance || 'want')}" title="${esc((FP.IMPORTANCE[g.importance] || FP.IMPORTANCE.want).hint)}">${esc((FP.IMPORTANCE[g.importance] || FP.IMPORTANCE.want).label)}</span>
        <span class="chip ${gs.status}">${statusText}</span>
      </div>
      <div class="meter goal-meter ${gs.status}" role="img" aria-label="${pct(gs.pct, 0)} saved"><span style="width:${Math.round(gs.pct * 100)}%"></span></div>
      <div class="goal-figs"><span class="num"><strong>${m(gs.saved)}</strong> of ${m(gs.target)}</span><span class="muted">${pct(gs.pct, 0)}</span></div>
      ${g.url ? `<p class="small goal-shop"><a href="${esc(safeUrl(g.url))}" target="_blank" rel="noopener noreferrer">View on ${esc(g.site || 'the shop')} ↗</a>${g.price ? ` · ${m(g.price)} when last checked${g.priceAt ? ` (${esc(fmtDay(g.priceAt.slice(0, 10)))})` : ''}${g.soldOut ? ' · sold out' : ''}${Math.abs(g.price - gs.target) >= 1 ? ` <button type="button" class="ghost-link" data-action="goal-retarget" data-id="${g.id}">Use as target</button>` : ''}` : ''}</p>` : ''}
      <p class="small">${pace}${!gs.done && !gs.onTrack && gs.shortBy ? ` <span class="muted">Short by ${m(gs.shortBy)}/month: push the date out, lower the target, or move it up the list.</span>` : ''}</p>
      ${gs.done ? '' : `<p class="small muted">${esc(FP.whereToKeep(J(), gs.monthsLeft))}</p>`}
      <div class="goal-add">
        <div class="affix"><span>${sym()}</span><input class="num" type="number" step="0.01" placeholder="Amount" aria-label="Amount to add to ${esc(g.name)}" id="ga-${g.id}"></div>
        <button type="button" class="primary" data-action="goal-add" data-id="${g.id}">Add money</button>
      </div>
      ${adds.length ? `<ul class="goal-log small muted">${adds.map(t => `<li>${esc(fmtDay(t.date))}: ${t.amount < 0 ? '−' : '+'}${m(Math.abs(t.amount), 2)}${couple() ? ` · ${esc(t.by === 'b' ? N(1) : N(0))}` : ''}${t.source === 'discord' ? ' · Discord' : ''} <button type="button" class="ghost-link" data-action="goal-undo" data-id="${t.id}">undo</button></li>`).join('')}</ul>` : ''}
      <details class="goal-edit" data-goal-edit="${g.id}" ${S.openGoal === g.id ? 'open' : ''}><summary class="small">Edit goal</summary>
        <div class="form">
          <div class="field"><label for="gt-${g.id}">Target</label><div class="affix"><span>${sym()}</span><input id="gt-${g.id}" class="num" type="number" min="0" step="any" value="${g.target}" data-goal="${g.id}" data-goal-field="target"></div></div>
          <div class="field"><label for="gd-${g.id}">Target month</label><input id="gd-${g.id}" type="month" value="${esc(g.date || '')}" data-goal="${g.id}" data-goal-field="date"></div>
          <div class="field"><label for="gu-${g.id}">Product link</label><input id="gu-${g.id}" type="url" inputmode="url" placeholder="https://shopee.ph/…" value="${esc(g.url || '')}" data-goal="${g.id}" data-goal-field="url"></div>
          <div class="field"><label for="gs-${g.id}">Saved before tracking</label><div class="affix"><span>${sym()}</span><input id="gs-${g.id}" class="num" type="number" min="0" step="any" value="${g.startSaved || 0}" data-goal="${g.id}" data-goal-field="startSaved"></div></div>
          <div class="field"><label for="gi-${g.id}">How important</label><select id="gi-${g.id}" data-goal="${g.id}" data-goal-field="importance">${Object.entries(FP.IMPORTANCE).map(([k, v]) => `<option value="${k}" ${k === (g.importance || 'want') ? 'selected' : ''}>${esc(v.label)}</option>`).join('')}</select></div>
          ${couple() ? `<div class="field"><label for="go-${g.id}">Whose</label><select id="go-${g.id}" data-goal="${g.id}" data-goal-field="owner">${OWNERS().map(([k, l]) => `<option value="${k}" ${k === (g.owner || 'joint') ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select></div>` : ''}
        </div>
        <div class="actions">
          <button type="button" data-action="goal-up" data-id="${g.id}" ${i === 0 ? 'disabled' : ''}>Move up</button>
          <button type="button" data-action="goal-down" data-id="${g.id}" ${i === n - 1 ? 'disabled' : ''}>Move down</button>
          <button type="button" class="danger" data-action="goal-del" data-id="${g.id}">${S.confirmDel === g.id ? 'Tap again to delete' : 'Delete goal'}</button>
        </div>
      </details>
    </article>`;
  }

  V.goals = {
    render() {
      const nextYear = FP.addMonths(todayISO(), 12);
      return `
        <div class="page-head"><span class="eyebrow">Saving up</span><h1>Goals</h1>
          <p>Trips, a wedding, a home deposit, a car. Each goal gets a monthly amount in the plan, sized to arrive on time, and you can see whether you're on track.</p></div>
        ${slot('summary', 'kpis')}
        ${slot('strategy')}
        <div class="grid g-side">
          <div class="stack">
            <form class="card" id="goal-form" autocomplete="off"><h2>Add a goal</h2>
              <div class="form">
                <div class="field wide"><label for="g-url">Product link <span class="muted">(optional)</span></label>
                  <div class="link-row"><input id="g-url" type="url" inputmode="url" placeholder="Paste a Shopee, Lazada, DataBlitz, TikTok Shop or FB link"><button type="button" data-action="goal-read-link">Get price</button></div>
                  <span class="hint" id="g-url-hint">Fills in the name and price from the listing. Check the price before adding; the link is saved with the goal.</span></div>
                <div class="field"><label for="g-name">What for</label><input id="g-name" placeholder="Japan trip" maxlength="40" required></div>
                <div class="field"><label for="g-target">Target</label><div class="affix"><span>${sym()}</span><input id="g-target" class="num" type="number" min="1" step="any" placeholder="6000" required></div></div>
                <div class="field"><label for="g-date">By</label><input id="g-date" type="month" value="${nextYear}" min="${todayISO().slice(0, 7)}"></div>
                <div class="field"><label for="g-saved">Already saved</label><div class="affix"><span>${sym()}</span><input id="g-saved" class="num" type="number" min="0" step="any" placeholder="0"></div></div>
                <div class="field"><label for="g-imp">How important</label><select id="g-imp">${Object.entries(FP.IMPORTANCE).map(([k, v]) => `<option value="${k}" ${k === 'want' ? 'selected' : ''}>${esc(v.label)}: ${esc(v.hint)}</option>`).join('')}</select></div>
                ${couple() ? `<div class="field"><label for="g-owner">Who is it for</label><select id="g-owner">${[['joint', 'Both of us (shared)'], ['a', `${N(0)} only`], ['b', `${N(1)} only`]].map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select><span class="hint">A personal goal is saved from that person's own money, not the joint account.</span></div>` : ''}
              </div>
              <div class="actions"><button type="submit" class="primary">Add goal</button></div>
            </form>
            <div class="card"><h2>Goals or retirement first?</h2>
              ${checkField('settings.goalsFirst', 'Fund goals before extra retirement savings')}
              <p class="small muted">${J() === 'SG' ? 'Ticked: goals are funded before SRS and CPF top-ups.' : J() === 'PH' ? 'Ticked: goals are funded before PERA.' : 'Ticked: goals are funded before HSA, IRA and extra 401(k) savings.'} The emergency fund, high-interest debt${J() === 'US' ? ' and the employer match' : ''} always come first. Unticked: goals get what's left after the tax-advantaged steps, which saves more tax but can leave goals short.</p>
            </div>
          </div>
          ${slot('list', 'stack')}
        </div>`;
    },
    slots: {
      summary({ plan }) {
        const gs = FP.goalsSummary(S.state, plan, todayISO());
        const tile = (label, value, sub) => `<div class="kpi"><span class="label">${label}</span><span class="value">${value}</span><span class="sub">${sub}</span></div>`;
        const behind = gs.goals.filter(g => !g.onTrack && !g.done).length;
        return [
          tile('Saved toward goals', m(gs.saved), `of ${m(gs.target)} across ${gs.goals.length} goal${gs.goals.length === 1 ? '' : 's'}`),
          tile('Needed per month', m(gs.needed), 'To reach every goal on time'),
          tile('Plan sets aside', m(gs.funded), behind ? `<span class="chip warning">${behind} behind</span>` : '<span class="chip good">All on track</span>')
        ].join('');
      },
      strategy({ plan }) {
        const live = (S.state.goals || []).filter(g => FP.savedFor(S.state, g) < (+g.target || 0));
        if (!live.length) return '';
        const today = todayISO();
        const cmp = FP.compareStrategies(S.state, plan, today);
        const cur = cmp.current;
        const fx = FP.goalFixes(S.state, plan, today, cur);
        const years = FP.goalsByYear(S.state, plan, today, cur);
        const late = r => r.late > 0;
        const fmtR = r => (r.reached === 'done' ? 'done' : r.reached ? fmtMonth(r.reached) : 'not within 10 years');
        const rows = cmp.results.map(r => {
          const lateOnes = r.rows.filter(x => x.remaining > 0.5 && late(x));
          const ok = r.rows.filter(x => x.remaining > 0.5 && !late(x)).length;
          return `<tr${r.strategy === cur ? ' class="current"' : ''}><td><strong>${esc(FP.STRATEGIES[r.strategy].short)}</strong>${r.strategy === cmp.best ? ' <span class="chip good">Best fit</span>' : ''}${r.strategy === cur ? ' <span class="chip">Using</span>' : ''}</td>
            <td class="n">${ok} of ${ok + lateOnes.length}</td>
            <td>${lateOnes.length ? lateOnes.map(x => `${esc(x.name)} <span class="muted">+${x.late >= 120 ? '10y+' : `${x.late} mo`}</span>${x.importance === 'need' ? ' <span class="imp imp-need">Need</span>' : ''}`).join(', ') : '<span class="muted">None</span>'}</td>
            <td class="n">${r.strategy === cur ? '' : `<button type="button" class="ghost-link" data-action="use-strategy" data-k="${r.strategy}">Use</button>`}</td></tr>`;
        }).join('');
        const yearRows = years.map(y => `<tr><td>${esc(y.year)}</td><td>${y.goals.map(g => esc(g.name)).join(', ')}</td><td class="n">${m(y.need)}</td><td class="n">${y.perMonth ? m(y.perMonth) + '/mo' : '–'}</td>
          <td>${y.late ? `<span class="chip warning">${y.late} late</span>` : '<span class="chip good">On time</span>'}</td></tr>`).join('');
        const fixList = fx.perGoal.length ? `<h3>To get everything on time</h3><ul class="fixes">
          ${fx.perGoal.map(f => `<li><strong>${esc(f.name)}</strong> lands ${f.newDate ? fmtMonth(f.newDate) : 'much later'} instead of ${fmtMonth(f.date)}.
            ${f.newDate ? `<button type="button" class="ghost-link" data-action="goal-apply-date" data-id="${f.id}" data-v="${f.newDate}">Move date to ${fmtMonth(f.newDate)}</button>` : ''}
            ${f.targetThatFits > 0 ? ` or <button type="button" class="ghost-link" data-action="goal-apply-target" data-id="${f.id}" data-v="${f.targetThatFits}">lower target to ${m(f.targetThatFits)}</button>` : ''}</li>`).join('')}
          <li>Or put about <strong>${m(fx.extraMonthly)}/month more</strong> toward goals (trim flexible spending, or a raise or bonus).</li></ul>` : `<p class="small"><span class="chip good">Everything on time</span> with ${esc(FP.STRATEGIES[cur].short.toLowerCase())}.</p>`;
        return `<div class="card strategy"><div class="card-head"><h2>Which goal first?</h2>
            <p>About <strong>${m(cmp.capacity.monthly)}/month</strong> can go to goals ${cmp.capacity.source === 'yours' ? '(your amount)' : 'from your plan'}. When goals compete for it, the order decides which land on time.</p></div>
          <div class="grid g2">
            <div class="form">
              ${selectField('settings.goalStrategy', 'How to prioritise', Object.entries(FP.STRATEGIES).map(([k, v]) => [k, v.label + (k === FP.DEFAULT_STRATEGY ? ' (default)' : '')]))}
              <p class="small muted">${esc(FP.STRATEGIES[cur].how)}</p>
              ${numField('settings.goalBudgetMonthly', 'Money for goals per month', { prefix: sym(), blankZero: true, placeholder: `${Math.round(cmp.capacity.monthly)} from plan`, hint: 'Leave blank to use what the plan frees up' })}
            </div>
            <div class="table-wrap"><table><thead><tr><th>Rule</th><th class="n">On time</th><th>Late</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>
          </div>
          <h3>By year</h3><div class="table-wrap"><table><thead><tr><th>Due</th><th>Goals</th><th class="n">Still needed</th><th class="n">Per month</th><th></th></tr></thead><tbody>${yearRows}</tbody></table></div>
          ${fixList}
        </div>`;
      },
      list({ plan }) {
        const goals = FP.sortedGoals(S.state);
        if (!goals.length) return '<div class="card"><p class="muted">No goals yet. Add one on the left: what it\'s for, how much, and by when.</p></div>';
        const funding = FP.goalFunding(plan);
        const cards = goals.map((g, i) => ({ id: g.id, html: goalCard(FP.goalStatus(S.state, g, todayISO(), funding[g.id] || 0), g, i, goals.length) }));
        if (!couple()) return cards.map(c => c.html).join('');
        // Grouped: shared goals, then each partner's own
        return FP.goalGroups(S.state, goals).map(grp => `<h2 class="goal-group">${esc(grp.label)} <span class="small muted">${grp.key === 'joint' ? 'from the joint account' : 'from their own money'}</span></h2>` +
          grp.goals.map(g => cards.find(c => c.id === g.id).html).join('')).join('');
      }
    }
  };

  V.monitor = {
    render() {
      const now = new Date();
      const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const sp = FP.spending(S.state.expenses, 0);
      const logged = FP.monthSummary(S.state, month, FP.localParts().date);
      const fromLog = logged.count > 0;
      return `
        <div class="page-head"><span class="eyebrow">Monthly check-in</span><h1>Monitor</h1>
          <p>Once a month, update balances and what you actually spent. Tracking the trend matters more than any single month.</p></div>
        ${slot('trend', 'kpis')}
        <div class="card"><div class="card-head"><h2>Net worth over time</h2><p>From your check-ins</p></div>
          <div class="chart-box short"><canvas id="ch-nw" aria-label="Net worth by month"></canvas></div></div>
        <div class="grid g2">
          <form class="card" id="checkin"><h2>New check-in</h2>
            <div class="form"><div class="field"><label for="ck-date">Month</label><input id="ck-date" type="month" value="${month}" required></div></div>
            ${(couple() ? [['joint', 'Shared accounts'], ['a', `${N(0)}'s own money`], ['b', `${N(1)}'s own money`]] : [[null, 'Accounts']]).map(([o, title]) => {
              const accs = S.state.accounts.filter(a => o === null || (a.owner || 'joint') === o);
              return `<h3 class="ck-group">${esc(title)}</h3>${accs.length ? `<div class="table-wrap"><table class="edit-table"><thead><tr><th>Account</th><th class="n">Balance now</th></tr></thead><tbody>
              ${accs.map(a => `<tr><td>${esc(a.name)}${FP.ACCOUNT_KINDS[a.kind] && FP.ACCOUNT_KINDS[a.kind].bucket === 'debt' ? ' <span class="small muted">(owed)</span>' : ''}</td>
                <td class="amount"><div class="affix"><span>${sym()}</span><input id="ck-a-${a.id}" class="num" type="number" min="0" step="any" value="${a.balance}" data-ck-acc="${a.id}" data-ck-owner="${esc(o || 'joint')}" ${FP.ACCOUNT_KINDS[a.kind] && FP.ACCOUNT_KINDS[a.kind].bucket === 'debt' ? 'data-ck-debt="1"' : ''} aria-label="${esc(a.name)} balance"></div></td></tr>`).join('')}
              </tbody>${o !== null ? `<tfoot><tr><td>Net</td><td class="n" data-ck-total="${o}"></td></tr></tfoot>` : ''}</table></div>` : `<p class="small muted">No ${o === 'joint' ? 'shared' : 'personal'} accounts yet. Add them on the <a href="#accounts">Accounts</a> page and set whose they are.</p>`}`;
            }).join('')}
            <h3>Spent this month</h3>
            <div class="form">${['essential', 'lifestyle', 'flexible'].map(k => `<div class="field"><label for="ck-s-${k}">${FP.EXPENSE_TYPES[k].label}</label>
              <div class="affix"><span>${sym()}</span><input id="ck-s-${k}" class="num" type="number" min="0" step="10" value="${Math.round(fromLog ? logged.byType[k] || 0 : sp[k] / 12)}"></div>
              <span class="hint">Budget ${pm(sp[k])}${fromLog ? ' · from your log' : ''}</span></div>`).join('')}</div>
            <div class="actions"><button type="submit" class="primary">Save check-in</button><span class="small muted">Also updates your account balances.</span></div>
          </form>
          <div class="card"><h2>History</h2>${slot('history', 'table-wrap')}</div>
        </div>
        <div class="card"><div class="card-head"><h2>Your data</h2><p>Stored only in this browser. Copy a backup now and then.</p></div>
          <div class="actions"><button data-action="copy-backup">Copy backup</button><button data-action="download-backup">Download backup</button>
            <button data-action="blank">Start blank</button><button data-action="load-ph">Couple example</button><button data-action="load-ph-single">Single example</button></div>
          <div class="field"><label for="import-box">Restore from a backup</label><textarea id="import-box" placeholder="Paste a backup here"></textarea></div>
          <div class="actions"><button data-action="import-backup" class="primary">Restore</button></div>
        </div>`;
    },
    slots: {
      trend({ plan }) {
        const snaps = S.state.snapshots;
        const tile = (label, value, sub) => `<div class="kpi"><span class="label">${label}</span><span class="value">${value}</span><span class="sub">${sub}</span></div>`;
        if (!snaps.length) return tile('Check-ins', '0', 'Save your first check-in below');
        const last = snaps[snaps.length - 1];
        const prev = snaps[snaps.length - 2];
        const first = snaps[0];
        const months = Math.max(1, monthDiff(first.date, last.date));
        const avg = (last.netWorth - first.netWorth) / months;
        const spent = sum(Object.values(last.spending || {}));
        const budget = plan.spend.total / 12;
        const sign = x => (x >= 0 ? '+' : '') + m(x);
        return [
          tile('Net worth', m(last.netWorth), `As of ${fmtMonth(last.date)}`),
          tile('Last month', prev ? `<span class="${last.netWorth >= prev.netWorth ? 'delta-good' : ''}">${sign(last.netWorth - prev.netWorth)}</span>` : '–', prev ? `Since ${fmtMonth(prev.date)}` : 'Need two check-ins'),
          tile('Average per month', `<span class="${avg >= 0 ? 'delta-good' : ''}">${sign(avg)}</span>`, `Over ${months} month${months > 1 ? 's' : ''}`),
          tile('Spent last check-in', m(spent), `<span class="chip ${spent <= budget ? 'good' : spent <= budget * 1.1 ? 'warning' : 'critical'}">${spent <= budget ? 'Within budget' : `${m(spent - budget)} over`}</span>`)
        ].join('');
      },
      history({ plan }) {
        const snaps = S.state.snapshots.slice().reverse();
        if (!snaps.length) return `<p class="muted">No check-ins yet.</p>`;
        const budget = plan.spend.total / 12;
        const own = couple();
        const ob = (s, k) => (s.byOwner && s.byOwner[k] != null ? m(s.byOwner[k]) : '–');
        return `<table><thead><tr><th>Month</th><th class="n">Net worth</th>${own ? `<th class="n">Shared</th><th class="n">${esc(N(0))}</th><th class="n">${esc(N(1))}</th>` : ''}<th class="n">Change</th><th class="n">Spent</th><th></th></tr></thead><tbody>
          ${snaps.map((s, i) => { const p = snaps[i + 1]; const spent = sum(Object.values(s.spending || {}));
            return `<tr><td>${fmtMonth(s.date)}</td><td class="n">${m(s.netWorth)}</td>${own ? `<td class="n">${ob(s, 'joint')}</td><td class="n">${ob(s, 'a')}</td><td class="n">${ob(s, 'b')}</td>` : ''}<td class="n">${p ? (s.netWorth >= p.netWorth ? '+' : '') + m(s.netWorth - p.netWorth) : '–'}</td>
            <td class="n">${m(spent)} <span class="chip ${spent <= budget ? 'good' : spent <= budget * 1.1 ? 'warning' : 'critical'}">${spent <= budget ? 'OK' : 'Over'}</span></td>
            <td class="del"><button class="ghost" data-action="del-snap" data-date="${esc(s.date)}" aria-label="Delete ${esc(s.date)}">✕</button></td></tr>`; }).join('')}
          </tbody></table>`;
      }
    },
    charts() {
      ckTotals();
      const snaps = S.state.snapshots;
      const s1 = cssVar('--s1');
      drawChart('ch-nw', {
        type: 'line',
        data: { labels: snaps.map(s => fmtMonth(s.date)), datasets: [{ label: 'Net worth', data: snaps.map(s => s.netWorth), borderColor: s1, backgroundColor: hexA(s1, 0.12), fill: true, borderWidth: 2, tension: 0.25,
          pointRadius: snaps.map((_, i) => (i === snaps.length - 1 ? 5 : 0)), pointBackgroundColor: s1, pointBorderColor: cssVar('--surface'), pointBorderWidth: 2, pointHoverRadius: 6 }]
          .concat(couple() && snaps.some(s => s.byOwner) ? [['joint', 'Shared', '--s3'], ['a', N(0), '--s2'], ['b', N(1), '--s7']].map(([k, l, c]) => ({ label: l, data: snaps.map(s => (s.byOwner ? s.byOwner[k] : null)), borderColor: cssVar(c), backgroundColor: cssVar(c), borderWidth: 1.5, borderDash: [4, 3], pointRadius: 0, tension: 0.25, spanGaps: true })) : []) },
        options: {
          interaction: { mode: 'index', intersect: false },
          scales: { x: { grid: { display: false } }, y: { grid: { color: cssVar('--grid') }, border: { display: false }, ticks: { callback: v => compact(v) } } },
          plugins: { legend: { display: couple() && snaps.some(s => s.byOwner), position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${m(c.raw)}` } } }
        }
      });
    }
  };

  /* ---------- Investments: watchlist, analysis, holdings ---------- */
  const INV = () => S.state.investments || (S.state.investments = { watchlist: [], holdings: [] });
  const invSymbols = () => [...new Set([...INV().watchlist, ...INV().holdings.map(h => h.symbol)].map(x => String(x).toUpperCase()))];
  const signPct = (x, d = 1) => (x == null ? '–' : `<span class="${x >= 0 ? 'delta-good' : 'delta-bad'}">${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(d)}%</span>`);
  const qmoney = (q, x) => (x == null ? '–' : q && q.currency && q.currency !== 'PHP' ? `${q.currency === 'USD' ? '$' : q.currency + ' '}${(+x).toLocaleString('en-US', { maximumFractionDigits: x < 10 ? 2 : 2 })}` : m(x, x < 100 ? 2 : 0));

  function ensureMarket(force) {
    const want = invSymbols().join(',');
    const mk = S.market || {};
    if (!(FP.syncState && FP.syncState.on && FP.syncMarket)) { S.market = { quotes: {}, off: true }; return; }
    if (mk.loading || (!force && mk.key === want && Date.now() - (mk.at || 0) < 5 * 60000)) return;
    S.market = Object.assign({}, mk, { loading: true, key: want });
    FP.syncMarket(invSymbols()).then(r => {
      S.market = { quotes: r.quotes || {}, fx: r.fx || {}, at: Date.now(), key: want, pending: !!r.loading };
      // Something still downloading on the bot: ask again shortly.
      clearTimeout(S.marketPoll);
      if (r.loading) S.marketPoll = setTimeout(() => { if (S.tab === 'invest') { ensureMarket(true); } }, 8000);
    })
      .catch(e => { S.market = Object.assign({}, S.market, { loading: false, error: e.message, at: Date.now() }); })
      .finally(() => { if (S.tab === 'invest') fillSlots(V.invest, S.ctx || compute()); });
  }
  const quoteOf = sym => ((S.market || {}).quotes || {})[String(sym).toUpperCase()] || null;

  V.invest = {
    render() {
      ensureMarket();
      return `
        <div class="page-head"><span class="eyebrow">Watch and compare</span><h1>Investments</h1>
          <p>Track stocks and funds you're considering (PSE, US and global), see how each has behaved, and how it fits your plan. Prices come through your bot: PSE closing prices from Phisix, the rest from Yahoo Finance.</p></div>
        ${slot('ready')}
        <div class="card"><div class="card-head"><h2>Watchlist</h2><p>Ranked by a screening score. Click a row for its chart.</p></div>
          <form class="link-row" id="watch-form" autocomplete="off"><input id="watch-sym" placeholder="Add a symbol: BDO, ALI, JFC, PSEI, VOO, AAPL, BTC" maxlength="20" aria-label="Symbol to watch"><button type="submit">Watch</button>
            <button type="button" class="ghost" data-action="market-refresh">Refresh</button></form>
          ${slot('watch', 'table-wrap')}
          <details class="small muted score-help"><summary>How the score works</summary>
            <p>0 to 100 from four equal parts, all from past prices: <strong>momentum</strong> (return over the last 12 months, skipping the latest month), <strong>risk-adjusted return</strong> (Sharpe ratio: return above a T-bill rate per unit of volatility), <strong>trend</strong> (price against its 50- and 200-day averages, or 10 and 40 weeks), and <strong>pain</strong> (smaller drawdowns and swings score higher). A stretched price (RSI above 75) loses 5 points. Similar to factor screens in gs-quant, simplified. It says how something has behaved, not what it will do.</p></details>
        </div>
        <div class="card">${slot('detail')}<div class="chart-box"><canvas id="ch-invest" aria-label="Price history with moving averages"></canvas></div></div>
        <div class="card"><div class="card-head"><h2>What you own</h2><p>Add holdings to see value, gains and how concentrated you are.</p></div>
          <form class="hold-form" id="hold-form" autocomplete="off">
            <input id="h-sym" placeholder="Symbol" maxlength="20" required aria-label="Symbol">
            <input id="h-shares" type="number" min="0" step="any" placeholder="Shares" required aria-label="Shares">
            <input id="h-cost" type="number" min="0" step="any" placeholder="Avg cost per share" aria-label="Average cost per share">
            ${couple() ? `<select id="h-owner" aria-label="Whose">${OWNERS().map(([k, l]) => `<option value="${k}">${esc(l)}</option>`).join('')}</select>` : ''}
            <button type="submit">Add</button></form>
          ${slot('holdings', 'table-wrap')}
        </div>
        <p class="small muted">${esc(FP.invest.DISCLAIMER)}</p>`;
    },
    slots: {
      ready({ plan }) {
        const r = FP.invest.readiness(S.state, plan);
        const mk = S.market || {};
        const note = mk.off ? '<p class="small"><span class="chip warning">Needs your bot</span> Prices come through the Surplus bot. Open this page from your bot\'s link (<code>/link</code> in Discord).</p>'
          : mk.loading || mk.pending ? '<p class="small muted">Fetching prices… A PSE stock\'s first load takes about half a minute while its history downloads; this updates by itself.</p>'
          : mk.error ? `<p class="small"><span class="chip warning">Couldn't load prices</span> ${esc(mk.error)}</p>` : '';
        return `<div class="card"><div class="card-head"><h2>Before you buy</h2><p>Your plan puts about <strong>${m(r.investMonthly)}/month</strong> into investments after goals and PERA.</p></div>
          ${r.notes.length ? `<ul class="notes">${r.notes.map(n => `<li><span class="chip ${n.tone}">${n.tone === 'critical' ? 'First' : 'Check'}</span> ${esc(n.text)}</li>`).join('')}</ul>` : '<p class="small"><span class="chip good">Ready</span> Emergency fund is full and no high-interest debt, so money for 5+ years can go into investments.</p>'}
          <p class="small muted">Most long-term money does best in low-cost, diversified funds (a PSEi index fund or ETF, or a global index fund) rather than a few single stocks. Single stocks are best kept to a small part of what you invest.</p>
          ${note}</div>`;
      },
      watch() {
        const list = INV().watchlist;
        if (!list.length) return '<p class="muted">Add a symbol above to start watching.</p>';
        const rows = list.map(sym => ({ sym, q: quoteOf(sym) }))
          .sort((a, b) => ((b.q && b.q.score && b.q.score.total) ?? -1) - ((a.q && a.q.score && a.q.score.total) ?? -1));
        return `<table class="watch"><thead><tr><th>Symbol</th><th class="n">Price</th><th class="n">1 mo</th><th class="n">1 yr</th><th class="n">Volatility</th><th class="n">Worst drop</th><th>Trend</th><th class="n">Score</th><th></th></tr></thead><tbody>
          ${rows.map(({ sym, q }) => {
            const a = q && q.analysis;
            if (!q || q.error || !a) return `<tr><td><strong>${esc(sym)}</strong></td><td colspan="7" class="muted small">${q && q.error ? esc(q.error) : (S.market || {}).loading || (q && q.loading) ? 'Loading… (a PSE stock takes about 30 s the first time)' : 'No data yet'}</td><td class="del"><button class="ghost" data-action="unwatch" data-sym="${esc(sym)}" aria-label="Stop watching ${esc(sym)}">✕</button></td></tr>`;
            const sc = q.score;
            return `<tr class="pick${S.investSel === q.symbol ? ' current' : ''}" data-action="invest-pick" data-sym="${esc(q.symbol)}"><td><strong>${esc(sym)}</strong><div class="small muted">${esc(q.name || '')}</div></td>
              <td class="n">${qmoney(q, a.price)}${a.change1d != null ? `<div class="small">${signPct(a.change1d)}</div>` : ''}</td>
              <td class="n">${signPct(a.ret1m)}</td><td class="n">${signPct(a.ret1y)}</td>
              <td class="n">${a.vol ? Math.round(a.vol * 100) + '%' : '–'}</td><td class="n">${a.maxDrawdown != null ? Math.round(a.maxDrawdown * 100) + '%' : '–'}</td>
              <td>${a.trend ? `<span class="chip ${a.trend === 'up' ? 'good' : a.trend === 'down' ? 'critical' : ''}">${a.trend}</span>` : '<span class="muted small">building</span>'}</td>
              <td class="n">${sc ? `<span class="score s-${sc.label.toLowerCase()}">${sc.total}</span>` : '<span class="muted small">needs history</span>'}</td>
              <td class="del"><button class="ghost" data-action="unwatch" data-sym="${esc(sym)}" aria-label="Stop watching ${esc(sym)}">✕</button></td></tr>`;
          }).join('')}</tbody></table>`;
      },
      detail() {
        const syms = invSymbols();
        if (!S.investSel || !syms.includes(S.investSel)) S.investSel = (INV().watchlist[0] || syms[0] || '').toUpperCase();
        const q = quoteOf(S.investSel);
        if (!q || !q.analysis) return `<h2>${esc(S.investSel || 'Chart')}</h2><p class="muted small">${(S.market || {}).loading ? 'Loading…' : 'Pick a symbol from the watchlist.'}</p>`;
        const a = q.analysis;
        const sc = q.score;
        const stat = (label, v, hint) => `<div class="stat"><span class="label">${label}</span><span class="value">${v}</span>${hint ? `<span class="sub">${hint}</span>` : ''}</div>`;
        return `<div class="card-head"><h2>${esc(q.symbol)} <span class="muted small">${esc(q.name || '')}</span></h2><p>${q.source === 'pse' ? 'PSE' : esc(q.kind || 'Market')} · ${esc(q.currency || '')} · ${a.points} prices from ${esc(fmtDay(a.from))}${a.perYear === 52 ? ' (weekly, daily for the last month)' : ''}</p></div>
          <div class="stats">
            ${stat('Price', qmoney(q, a.price), a.high52 ? `1-yr range ${qmoney(q, a.low52)} to ${qmoney(q, a.high52)}` : '')}
            ${stat('Return', `1 yr ${signPct(a.ret1y)}`, `YTD ${signPct(a.ytd)} · 6 mo ${signPct(a.ret6m)} · 3 mo ${signPct(a.ret3m)}${a.ret3yAnn != null ? ` · ${signPct(a.ret3yAnn)}/yr since ${esc(a.from.slice(0, 4))}` : ''}`)}
            ${stat('Volatility', a.vol ? Math.round(a.vol * 100) + '% a year' : '–', 'Typical yearly swing')}
            ${stat('Sharpe ratio', a.sharpe != null ? a.sharpe.toFixed(2) : '–', 'Return above T-bills per unit of risk; above 0.5 is decent')}
            ${stat('Worst drop', a.maxDrawdown != null ? Math.round(a.maxDrawdown * 100) + '%' : '–', `Peak to bottom, last year${a.drawdown != null ? ` · now ${Math.round(a.drawdown * 100)}% from high` : ''}`)}
            ${stat('RSI', a.rsi != null ? Math.round(a.rsi) : '–', 'Above 70: rose fast; below 30: fell fast')}
            ${a.beta != null ? stat('Beta', a.beta.toFixed(2), `vs ${esc(q.benchmark)}; 1 = moves with the market`) : ''}
            ${stat('Score', sc ? `${sc.total} · ${sc.label}` : '–', sc ? `Momentum ${Math.round(sc.parts.momentum)} · Risk-adj ${Math.round(sc.parts.sharpe)} · Trend ${Math.round(sc.parts.trend)} · Pain ${Math.round(sc.parts.pain)} (each /25)` : 'Needs about 30 prices')}
          </div>
          ${a.flags && a.flags.length ? `<p class="small">${a.flags.map(f => `<span class="chip ${f.tone === 'good' ? 'good' : f.tone === 'warning' ? 'warning' : ''}">${esc(f.text)}</span>`).join(' ')}</p>` : ''}`;
      },
      holdings() {
        const hs = INV().holdings;
        if (!hs.length) return '<p class="muted small">Nothing added yet.</p>';
        const prices = {};
        for (const h of hs) { const q = quoteOf(h.symbol); if (q) prices[h.symbol] = { price: q.price || (q.analysis && q.analysis.price), currency: q.currency, kind: q.kind }; }
        const pf = FP.invest.portfolio(hs, prices, (S.market || {}).fx || {});
        return `<table><thead><tr><th>Symbol</th>${couple() ? '<th>Whose</th>' : ''}<th class="n">Shares</th><th class="n">Value</th><th class="n">Gain</th><th class="n">Weight</th><th></th></tr></thead><tbody>
          ${pf.rows.map(r => `<tr><td><strong>${esc(r.symbol)}</strong></td>${couple() ? `<td>${esc(r.owner === 'a' ? N(0) : r.owner === 'b' ? N(1) : 'Shared')}</td>` : ''}<td class="n">${(+r.shares).toLocaleString('en-US')}</td>
            <td class="n">${r.value != null ? m(r.value) : '–'}</td><td class="n">${r.gain != null ? `${r.gain >= 0 ? '+' : '−'}${m(Math.abs(r.gain))} ${signPct(r.gainPct)}` : '–'}</td><td class="n">${Math.round(r.weight * 100)}%</td>
            <td class="del"><button class="ghost" data-action="del-holding" data-id="${esc(r.id)}" aria-label="Remove ${esc(r.symbol)}">✕</button></td></tr>`).join('')}
          </tbody><tfoot><tr><td><strong>Total</strong></td>${couple() ? '<td></td>' : ''}<td></td><td class="n"><strong>${m(pf.total)}</strong></td><td class="n">${pf.cost ? `${pf.total - pf.cost >= 0 ? '+' : '−'}${m(Math.abs(pf.total - pf.cost))}` : ''}</td><td></td><td></td></tr></tfoot></table>
          ${pf.warnings.map(w => `<p class="small"><span class="chip warning">Check</span> ${esc(w)}</p>`).join('')}`;
      }
    },
    charts() {
      const q = quoteOf(S.investSel);
      if (!q || !q.points || !q.points.length) return;
      const pts = q.points.filter(p => p.date >= new Date(Date.now() - 400 * 86400000).toISOString().slice(0, 10));
      const avg = n => pts.map((_, i) => { const all = q.points; const k = all.indexOf(pts[i]); if (k < n - 1) return null; let t = 0; for (let j = k - n + 1; j <= k; j++) t += all[j].close; return t / n; });
      const weekly = q.analysis && q.analysis.perYear === 52;
      const s1 = cssVar('--s1');
      drawChart('ch-invest', {
        type: 'line',
        data: { labels: pts.map(p => fmtDay(p.date)), datasets: [
          { label: q.symbol, data: pts.map(p => p.close), borderColor: s1, backgroundColor: s1, borderWidth: 2, pointRadius: 0, tension: 0.15 },
          { label: weekly ? '10-week average' : '50-day average', data: avg(weekly ? 10 : 50), borderColor: cssVar('--s2'), borderWidth: 1.5, pointRadius: 0, borderDash: [4, 3] },
          { label: weekly ? '40-week average' : '200-day average', data: avg(weekly ? 40 : 200), borderColor: cssVar('--s3') || '#999', borderWidth: 1.5, pointRadius: 0, borderDash: [2, 3] }
        ] },
        options: {
          interaction: { mode: 'index', intersect: false },
          scales: { x: { grid: { display: false }, ticks: { maxTicksLimit: 8 } }, y: { grid: { color: cssVar('--grid') }, border: { display: false } } },
          plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } }, tooltip: { callbacks: { label: c => `${c.dataset.label}: ${c.raw == null ? '–' : qmoney(q, c.raw)}` } } }
        }
      });
    }
  };

  // Check-in: net per group (shared / each partner) as balances are typed.
  function ckTotals() {
    for (const cell of app.querySelectorAll('[data-ck-total]')) {
      let t = 0;
      for (const el of app.querySelectorAll(`[data-ck-owner="${cell.dataset.ckTotal}"]`)) t += (parseFloat(el.value) || 0) * (el.dataset.ckDebt ? -1 : 1);
      cell.textContent = m(t);
    }
  }
  app.addEventListener('input', e => { if (e.target.dataset && e.target.dataset.ckAcc) ckTotals(); });

  /* ---------- formatting ---------- */
  function compact(v, withSym) {
    const a = Math.abs(v);
    const s = a >= 1e6 ? `${(v / 1e6).toFixed(a >= 1e7 ? 1 : 2)}M` : a >= 1e3 ? `${(v / 1e3).toFixed(0)}k` : `${Math.round(v)}`;
    return withSym ? (v < 0 ? '−' + sym() + s.replace('-', '') : sym() + s) : (v < 0 ? s.replace('-', '−') : s);
  }
  function hexA(hex, a) {
    const h = hex.replace('#', '');
    if (h.length !== 6) return hex;
    return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
  }
  function fmtMonth(d) {
    const [y, mo] = String(d).split('-').map(Number);
    if (!y || !mo) return esc(d);
    return new Date(y, mo - 1, 1).toLocaleDateString('en-GB', { month: 'short', year: 'numeric' });
  }
  function monthDiff(a, b) {
    const [y1, m1] = a.split('-').map(Number);
    const [y2, m2] = b.split('-').map(Number);
    return (y2 - y1) * 12 + (m2 - m1);
  }

  /* ---------- charts ---------- */
  // Roadmap: life stages as soft bands behind the chart, with a label at the top of each,
  // and thin markers for the big moments (a purchase, financial independence).
  const stageBands = {
    id: 'stageBands',
    beforeDatasetsDraw(chart, _a, opts) {
      if (!opts || !opts.bands) return;
      const { top, bottom } = chart.chartArea;
      const xs = chart.scales.x;
      const at = y => xs.getPixelForValue(chart.data.labels.indexOf(y));
      const c = chart.ctx;
      c.save();
      c.font = `600 12px ${cssVar('--font-body')}`;
      for (const b of opts.bands) {
        const i0 = chart.data.labels.indexOf(b.from), i1 = chart.data.labels.indexOf(b.to);
        if (i0 < 0) continue;
        const x0 = at(b.from) - (i0 > 0 ? (at(b.from) - xs.getPixelForValue(i0 - 1)) / 2 : 0);
        const x1 = i1 < 0 ? chart.chartArea.right : at(b.to) + (i1 < chart.data.labels.length - 1 ? (xs.getPixelForValue(i1 + 1) - at(b.to)) / 2 : 0);
        c.fillStyle = hexA(b.color, 0.09);
        c.fillRect(x0, top, x1 - x0, bottom - top);
        c.fillStyle = hexA(b.color, 0.9);
        c.fillRect(x0, top, x1 - x0, 3);
        if (x1 - x0 > 48) { c.fillStyle = cssVar('--ink-2'); c.fillText(b.label.toUpperCase(), x0 + 6, top + 16); }
      }
      c.strokeStyle = cssVar('--muted');
      c.setLineDash([2, 3]);
      for (const mk of opts.marks || []) {
        const x = at(mk.year);
        if (!isFinite(x) || x < 0) continue;
        c.beginPath(); c.moveTo(x, top + 22); c.lineTo(x, bottom); c.stroke();
      }
      c.restore();
    }
  };
  const retireLine = {
    id: 'retireLine',
    afterDatasetsDraw(chart, _args, opts) {
      if (!opts || opts.age == null) return;
      const x = chart.scales.x.getPixelForValue(chart.data.labels.indexOf(opts.age));
      if (!isFinite(x) || x < 0) return;
      const { top, bottom } = chart.chartArea;
      const c = chart.ctx;
      c.save();
      c.strokeStyle = cssVar('--muted');
      c.setLineDash([3, 3]);
      c.beginPath(); c.moveTo(x, top); c.lineTo(x, bottom); c.stroke();
      c.setLineDash([]);
      c.fillStyle = cssVar('--ink-2');
      c.font = `500 12px ${cssVar('--font-body')}`;
      c.fillText('Retire', x + 5, top + 12);
      c.restore();
    }
  };

  function drawChart(id, config) {
    if (typeof Chart === 'undefined') {
      const el = document.getElementById(id);
      if (el) el.parentElement.innerHTML = '<p class="muted small">Chart library did not load. The tables show the same numbers.</p>';
      return;
    }
    const el = document.getElementById(id);
    if (!el) return;
    // Nothing but zeros: say so, instead of drawing empty axes.
    const vals = config.data.datasets.flatMap(d => d.data || []).map(v => (v && typeof v === 'object' ? v.y : v)).filter(v => v != null && isFinite(v));
    let ph = el.parentElement.querySelector('.empty-chart');
    if (!vals.some(v => Math.abs(v) >= 1)) {
      if (S.charts[id]) { S.charts[id].destroy(); delete S.charts[id]; }
      el.hidden = true;
      if (!ph) { ph = document.createElement('p'); ph.className = 'empty-chart'; el.parentElement.appendChild(ph); }
      ph.textContent = config.emptyText || 'Nothing to chart yet. Add your pay on Income & tax and your spending on Budget.';
      return;
    }
    el.hidden = false;
    if (ph) ph.remove();
    Chart.defaults.color = cssVar('--ink-2');
    Chart.defaults.font.family = cssVar('--font-body');
    Chart.defaults.font.size = 12;
    Chart.defaults.borderColor = cssVar('--grid');
    if (S.charts[id] && S.charts[id].canvas === el) {
      const ch = S.charts[id];
      ch.data = config.data;
      ch.options = Object.assign({ responsive: true, maintainAspectRatio: false, animation: false }, config.options);
      ch.update('none');
      return;
    }
    if (S.charts[id]) S.charts[id].destroy();
    S.charts[id] = new Chart(el, {
      type: config.type,
      data: config.data,
      options: Object.assign({ responsive: true, maintainAspectRatio: false, animation: false }, config.options),
      plugins: [retireLine, stageBands]
    });
  }

  /* ---------- Upload & tools: documents into Surplus, and the calculators Jarvis uses ---------- */
  S.calcTab = 'tax';
  S.uploads = [];
  const thisYear = () => +FP.localParts().date.slice(0, 4);
  const CALCS = [['tax', 'Take-home & tax'], ['13th', '13th month'], ['house', 'House'], ['mp2', 'Pag-IBIG MP2'], ['loan', 'Loans']];
  function calcDefaults() {
    const ppl = FP.calc.people(S.state);
    const sal = Math.round((+ppl[0].person.salary || 0) / 12);
    return {
      tax: { who: '0', salary: '', allowance: '', taxableAllowance: '', freelance: '', thirteenth: '', bonus: '', compare: true },
      '13th': { who: '0', salary: sal || '', year: thisYear() + 1, start: '', end: '', raise: '', raiseFrom: '', unpaid: '', days: '261' },
      house: { price: 20000000, year: thisYear() + 15, down: 20, costs: 6, rate: 7, years: 20, growth: 0, inflation: 4 },
      mp2: { monthly: 1000, lump: '', years: 5, rate: FP.calc.RATES.mp2.rate, payout: 'compounded' },
      loan: { kind: 'sss', amount: 40000, months: '', rate: '', addon: false }
    };
  }
  const cin = () => (S.calcIn = S.calcIn || calcDefaults());
  const cf = (k, label, o = {}) => {
    const v = cin()[S.calcTab][k];
    const id = `c-${k}`;
    if (o.options) {
      return `<div class="field"><label for="${id}">${label}</label><select id="${id}" data-calc="${k}">${o.options.map(([val, l]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>${o.hint ? `<span class="hint">${o.hint}</span>` : ''}</div>`;
    }
    if (o.check) return `<div class="field check"><input id="${id}" type="checkbox" data-calc="${k}" ${v ? 'checked' : ''}><label for="${id}">${label}</label></div>`;
    const type = o.type || 'number';
    return `<div class="field"><label for="${id}">${label}</label><div class="affix">${o.prefix ? `<span>${o.prefix}</span>` : ''}<input id="${id}" ${type === 'number' ? 'class="num" inputmode="decimal" min="0" step="any"' : ''} type="${type}" data-calc="${k}" value="${esc(v)}" ${o.placeholder ? `placeholder="${esc(o.placeholder)}"` : ''}>${o.suffix ? `<span>${o.suffix}</span>` : ''}</div>${o.hint ? `<span class="hint">${o.hint}</span>` : ''}</div>`;
  };
  const whoOptions = (others = true) => FP.calc.people(S.state).map(x => [String(x.i), x.name]).concat(others ? [['', 'Someone else']] : []);
  const calcForm = () => {
    const P = sym();
    switch (S.calcTab) {
      case 'tax': return cf('who', 'Whose pay', { options: whoOptions(), hint: 'Starts from their pay in Surplus; only what you fill in changes' }) +
        cf('salary', 'Monthly basic salary', { prefix: P, placeholder: 'as in Surplus' }) +
        cf('allowance', 'Non-taxable allowances a month', { prefix: P, placeholder: 'as in Surplus' }) +
        cf('taxableAllowance', 'Taxable allowances a month', { prefix: P, placeholder: 'as in Surplus' }) +
        cf('freelance', 'Freelance income a month', { prefix: P, placeholder: 'as in Surplus' }) +
        cf('thirteenth', '13th month pay', { prefix: P, placeholder: 'one month\'s basic' }) +
        cf('bonus', 'Other bonuses a year', { prefix: P, placeholder: 'as in Surplus' }) +
        cf('compare', 'Compare side by side with everyone now', { check: true });
      case '13th': return cf('who', 'Whose', { options: whoOptions(), hint: 'For the tax on it' }) +
        cf('salary', 'Monthly basic salary', { prefix: P }) + cf('year', 'Year', { placeholder: String(thisYear()) }) +
        cf('start', 'Started on', { type: 'date', hint: 'Leave blank if there all year' }) + cf('end', 'Last day', { type: 'date', hint: 'Only if leaving that year' }) +
        cf('raise', 'Raise to', { prefix: P, hint: 'New monthly basic' }) + cf('raiseFrom', 'Raise from', { type: 'date' }) +
        cf('unpaid', 'Unpaid leave days', { suffix: 'days' }) +
        cf('days', 'Work week', { options: [['261', '5 days (261 a year)'], ['313', '6 days (313 a year)']] });
      case 'house': return cf('price', 'House price today', { prefix: P }) + cf('year', 'Buy in', { hint: `Year; you are ${+S.state.profile.age || '?'} now` }) +
        cf('down', 'Down payment', { suffix: '%' }) + cf('costs', 'Taxes and fees', { suffix: '%', hint: 'Transfer tax, registration, notary' }) +
        cf('rate', 'Loan rate', { suffix: '% a year' }) + cf('years', 'Loan term', { suffix: 'years' }) +
        cf('growth', 'House prices rise', { suffix: '% a year' }) + cf('inflation', 'Living costs rise', { suffix: '% a year' });
      case 'mp2': return cf('monthly', 'Each month', { prefix: P, hint: 'At least ₱500' }) + cf('lump', 'Lump sum at the start', { prefix: P }) +
        cf('years', 'Years', { suffix: 'years', hint: 'MP2 matures in 5' }) + cf('rate', 'Dividend rate', { suffix: '%', hint: FP.calc.RATES.mp2.note }) +
        cf('payout', 'Dividends', { options: [['compounded', 'Added to the savings'], ['yearly', 'Paid out every year']] });
      case 'loan': return cf('kind', 'Loan', { options: [['sss', 'SSS salary loan'], ['mpl', 'Pag-IBIG multi-purpose'], ['housing', 'Pag-IBIG housing'], ['bank', 'Bank or car loan']] }) +
        cf('amount', 'Amount', { prefix: P }) + cf('months', 'Months', { placeholder: 'usual term' }) +
        cf('rate', 'Interest rate', { suffix: '% a year', placeholder: 'usual rate' }) + cf('addon', 'Add-on rate (common for car loans)', { check: true });
    }
    return '';
  };
  const num = v => (v === '' || v == null ? null : +v);
  const tbl = (head, rows, foot) => `<div class="table-wrap"><table><thead><tr>${head.map((h, i) => `<th${i ? ' class="n"' : ''}>${h}</th>`).join('')}</tr></thead><tbody>${rows.map(r => `<tr>${r.map((c, i) => `<td${i ? ' class="n"' : ''}>${c}</td>`).join('')}</tr>`).join('')}</tbody>${foot ? `<tfoot><tr>${foot.map((c, i) => `<th${i ? ' class="n"' : ''}>${c}</th>`).join('')}</tr></tfoot>` : ''}</table></div>`;
  const kpi = (label, value, sub) => `<div class="kpi"><span class="label">${label}</span><span class="value">${value}</span>${sub ? `<span class="sub">${sub}</span>` : ''}</div>`;
  const calcOut = {
    tax() {
      const i = cin().tax;
      const r = FP.calc.tax(S.state, { who: i.who, salary: num(i.salary), allowance: num(i.allowance), taxableAllowance: num(i.taxableAllowance), freelance: num(i.freelance), thirteenth: num(i.thirteenth), bonus: num(i.bonus) });
      const F = r.F;
      const lines = F => [
        ['Basic salary', m(F.basic, 2)], ['Non-taxable allowances', m(F.allowance, 2)], ['Taxable allowances', m(F.taxableAllowance, 2)],
        ['SSS', `−${m(F.k.sss ? F.k.sss.ee : (F.k.sssEe || 0), 2)}`], ['PhilHealth', `−${m(F.k.philhealth ? F.k.philhealth.ee : (F.k.phEe || 0), 2)}`], ['Pag-IBIG', `−${m(F.k.pagibig ? F.k.pagibig.ee : (F.k.hdmfEe || 0), 2)}`],
        ['Tax withheld', `−${m(F.withholding, 2)}`], ['<strong>Take-home a month</strong>', `<strong>${m(F.net, 2)}</strong>`],
        ['13th month and bonuses a year', m(F.bonus)], ['Of which tax-free', m(F.exemptBonus)], ['Tax on bonuses', `−${m(F.bonusTax)}`],
        ['Freelance a month', m(F.freelance)], ['Set aside for its tax', `−${m(F.freelanceTax)}`],
        ['<strong>Take-home for the year</strong>', `<strong>${m(F.yearTake)}</strong>`]];
      const one = lines(F);
      let body;
      if (i.compare) {
        const cols = FP.calc.taxCompare(S.state, r);
        const all = cols.map(c => lines(c.F));
        body = tbl(['', ...cols.map(c => esc(c.head))], one.map((row, k) => [row[0], ...all.map(L => L[k][1])]));
      } else body = tbl(['', 'Amount'], one);
      return `<div class="kpis">${kpi('Take-home a month', m(F.net), `${r.who ? esc(r.who.name) : 'What-if'}, regular payslip`)}${kpi('Tax a year', m(F.full.totalTax), `${pct(F.full.marginal || 0, 0)} on the next peso`)}${kpi('Take-home a year', m(F.yearTake), '13th month and bonuses included')}</div>${body}
        <p class="small muted">The ${m(FP.RULES.PH.bonusExempt)} on the 13th month and bonuses is tax-free; the rest is taxed with the year-end pay. Contributions follow the 2026 tables.</p>`;
    },
    '13th'() {
      const i = cin()['13th'];
      const t = FP.calc.thirteenth({ salary: num(i.salary), year: num(i.year), start: i.start || null, end: i.end || null, unpaid: num(i.unpaid), days: +i.days,
        raises: i.raise && i.raiseFrom ? [{ amount: +i.raise, from: i.raiseFrom }] : [] });
      const who = i.who !== '' ? FP.calc.people(S.state)[+i.who] : null;
      const other = who ? FP.calc.payFromSurplus(who.person).bonus : 0;
      const tx = FP.calc.thirteenthTax(t.thirteenth, other, who ? Object.assign({}, who.person, { salary: t.latest * 12 }) : { salary: t.latest * 12 });
      const mo = x => new Date(`${x}-15T12:00:00`).toLocaleDateString('en', { month: 'short' });
      return `<div class="kpis">${kpi(`13th month ${t.year}`, m(t.thirteenth, 2), t.leaving ? 'Paid with the final pay' : 'Due by December 24')}${t.sofar != null ? kpi('Earned so far', m(t.sofar, 2), 'Through last month') : ''}${kpi('After tax', m(tx.after, 2), tx.taxed ? `${m(tx.taxed)} over the ₱90,000 is taxed` : 'All of it tax-free')}</div>
        ${tbl(['Month', 'Basic', 'Days worked', 'Earned'], t.rows.map(r => [mo(r.month), r.rates.map(x => m(x)).join(' → ') || '–', `${r.worked} of ${r.days}`, m(r.earned, 2)]),
          ['Total basic earned', '', '', m(t.basicEarned + t.unpaidAmt, 2)])}
        ${t.unpaid ? `<p class="small">Less ${t.unpaid} unpaid day${t.unpaid === 1 ? '' : 's'} at ${m(t.daily, 2)} = −${m(t.unpaidAmt, 2)}.</p>` : ''}
        <p class="small muted">PD 851: basic salary earned in the year ÷ 12. Allowances, overtime and commissions don't count. ${other ? `${who ? esc(who.name) : ''} has ${m(other)} of other bonuses in Surplus, which share the ₱90,000 tax-free limit.` : ''}</p>`;
    },
    house() {
      const i = cin().house;
      const h = FP.calc.house(S.state, { price: num(i.price), year: num(i.year), down: num(i.down), costs: num(i.costs), rate: num(i.rate), years: num(i.years), growth: num(i.growth), inflation: num(i.inflation) });
      return `<div class="kpis">${kpi(`Cash by ${h.year}`, m(h.cash), `${h.downPct}% down + ${h.costsPct}% fees`)}${kpi('Loan payment', m(h.pay), `a month for ${h.years} years at ${h.rate}%`)}${kpi('Household gross needed', m(h.need), h.times ? `${h.times.toFixed(1)}× today's ${m(h.grossNow)}` : 'a month')}${kpi('Save for the cash', m(h.monthly), h.short ? `a month for ${h.n} years at ${h.ret}%` : 'Already covered')}</div>
        ${tbl(['', 'Price', 'Cash', 'Payment', 'Gross a month'], h.levers.map(l => [esc(l.label), m(l.price), m(l.cash), m(l.pay), m(l.need)]))}
        <p class="small">A bank wants the payment under ${h.cap}% of gross pay (${m(h.grossBank)} a month). To live as you do now, with costs rising ${h.infl}% a year (${m(h.costsThen)} a month by ${h.year}), and still save ${h.saveRate}%, you'd need ${m(h.takeComfort)} take-home, about ${m(h.grossComfort)} gross. ${h.growthNeeded != null ? `That's pay rising ${pct(Math.max(0, h.growthNeeded), 1)} a year from today.` : ''}</p>
        <p class="small muted">Savings counted: cash and investments above the emergency fund (${m(h.have)} today, ${m(h.haveThen)} by ${h.year}). Money left each month with the plan: ${m(h.leftNow)}.</p>`;
    },
    mp2() {
      const i = cin().mp2;
      const r = FP.calc.mp2({ monthly: num(i.monthly), lump: num(i.lump), years: num(i.years), rate: num(i.rate), payout: i.payout });
      return `<div class="kpis">${kpi('At maturity', m(r.bal), `after ${r.years} years`)}${kpi('You put in', m(r.put))}${kpi('Dividends', m(r.earned), r.payout === 'yearly' ? 'Paid out yearly' : 'Compounded')}</div>
        ${tbl(['Year', 'Put in', 'Dividend', 'Balance'], r.rows.map(x => [x.y, m(x.putY), m(x.div, 2), m(x.bal)]))}
        <p class="small muted">${esc(FP.calc.RATES.mp2.note)} Dividends are tax-free.</p>`;
    },
    loan() {
      const i = cin().loan;
      const r = FP.calc.loan(S.state, { kind: i.kind, amount: num(i.amount), months: num(i.months), rate: num(i.rate), addon: !!i.addon });
      return `<div class="kpis">${kpi('Monthly payment', m(r.pay, 2), `${r.months} months at ${r.rate}%${r.addon ? ' add-on' : ''}`)}${kpi('Total interest', m(r.total - r.P), `of ${m(r.total)} paid`)}${r.fee ? kpi('Service fee', m(r.fee), `You receive ${m(r.P - r.fee)}`) : ''}${r.takeHome ? kpi('Share of take-home', pct(r.pay / r.takeHome, 0), `of ${m(r.takeHome)} a month`) : ''}</div>
        ${r.years.length > 1 ? tbl(['Year', 'Interest', 'Principal', 'Still owed'], r.years.map(x => [x.y, m(x.int), m(x.prin), m(x.bal)])) : ''}
        ${r.equiv != null ? `<p class="small">An add-on rate of ${r.rate}% costs about the same as ${r.equiv.toFixed(1)}% on the diminishing balance.</p>` : ''}
        <p class="small muted">${esc(r.note)}</p>`;
    }
  };

  V.tools = {
    render() {
      // Served by Surplus itself (not a file or a frame): the upload goes to that server.
      const server = (FP.syncState && FP.syncState.on) || (/^https?:$/.test(location.protocol) && window.self === window.top && !FP.syncState.error);
      const two = couple();
      return `
        <div class="page-head"><span class="eyebrow">Upload &amp; tools</span><h1>Bring in your documents</h1>
          <p>Payslips and bank or e-wallet statements go straight into Surplus: payslips show under Income &amp; tax, statements under Accounts, where the balance is set and spending you haven't logged waits for you. The same reader as Discord and the PC folders, with no AI.</p></div>
        <div class="card">
          <div class="card-head"><h2>Upload</h2><p>PDF, CSV or a photo · several at once</p></div>
          ${server ? `<label class="drop" id="up-drop" for="up-file">
              <input id="up-file" type="file" multiple accept=".pdf,.csv,application/pdf,text/csv,image/*">
              <strong>Drop files here or choose them</strong>
              <span class="small muted">Payslips, bank statements (BDO, BPI, Metrobank, credit cards…), GCash and Maya statements</span></label>
            <div class="form">
              <div class="field"><label for="up-want">It's a</label><select id="up-want"><option value="">Work it out</option><option value="payslip">Payslip</option><option value="statement">Bank or e-wallet statement</option></select></div>
              ${two ? `<div class="field"><label for="up-who">Payslip of</label><select id="up-who"><option value="">Work it out from the name</option><option value="a">${esc(N(0))}</option><option value="b">${esc(N(1))}</option></select></div>` : ''}
            </div>
            <p class="small muted">Receipts go on <a href="#spend">Spend</a>. Locked PDFs: type the password when asked; it opens that file only and is never saved.</p>`
          : '<p class="small muted">Uploading needs the Surplus server: open Surplus from your personal link (the PC or the hosted app). The calculators below work anywhere.</p>'}
          ${slot('uploads')}
        </div>
        <div class="card">
          <div class="card-head"><h2>Calculators</h2><p>The same ones Jarvis uses, on your Surplus figures</p></div>
          <div class="seg wrap-seg" role="radiogroup" aria-label="Calculator">${CALCS.map(([k, l]) => `<label><input type="radio" name="calc-tab" value="${k}" ${S.calcTab === k ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
          <div class="grid g-side">
            <form class="form calc-form" id="calc-form" novalidate>${calcForm()}</form>
            <div class="stack calc-out" aria-live="polite">${slot('calcOut', 'stack')}</div>
          </div>
        </div>`;
    },
    slots: {
      uploads() {
        if (!S.uploads.length) return '';
        const icon = { working: '', ok: 'good', dup: '', locked: 'warning', error: 'critical' };
        return `<ul class="uploads">${S.uploads.map((u, k) => `<li><span class="chip ${icon[u.status]}">${u.status === 'working' ? 'Reading…' : u.status === 'ok' ? (u.kind === 'payslip' ? 'Payslip' : 'Statement') : u.status === 'dup' ? 'Already in' : u.status === 'locked' ? 'Locked' : 'Not read'}</span>
          <div><strong>${esc(u.name)}</strong><p class="small ${u.status === 'error' ? '' : 'muted'}">${esc(u.message || '')}</p>
          ${u.status === 'locked' ? `<div class="actions"><input type="password" id="up-pw-${k}" autocomplete="off" aria-label="Password for ${esc(u.name)}" placeholder="Password"><button type="button" class="primary" data-action="up-pw" data-k="${k}">Open</button></div>` : ''}</div>
          ${u.goTo ? `<a class="small" href="#${u.goTo}">${u.goTo === 'income' ? 'See on Income &amp; tax' : 'Review on Accounts'}</a>` : ''}</li>`).join('')}</ul>`;
      },
      calcOut() {
        try { return calcOut[S.calcTab](); } catch (e) { return `<p class="small muted">${esc(e.message)}</p>`; }
      }
    }
  };

  async function uploadOne(u, password) {
    u.status = 'working'; u.message = ''; u.goTo = null;
    fillSlots(V.tools, S.ctx);
    try {
      const out = await FP.syncDocument(u.file, { want: u.want, who: u.who, by: getBy(), password: password || undefined });
      if (out.state && out.state.profile) { S.state = FP.normalize(out.state); FP.save(S.state, { quiet: true }); }
      u.status = out.ok ? (out.duplicate ? 'dup' : 'ok') : out.kind === 'locked' ? 'locked' : 'error';
      u.kind = out.kind; u.message = out.message; u.goTo = out.ok ? out.goTo : null;
      if (out.ok) u.file = null;   // nothing kept in the page once it's in
    } catch (e) {
      u.status = 'error'; u.message = /413/.test(e.message) ? 'That file is too big (over 20 MB).' : `Couldn't send it: ${e.message}`;
    }
    if (S.tab === 'tools') fillSlots(V.tools, S.ctx);
  }
  async function uploadFiles(files) {
    const want = (document.getElementById('up-want') || {}).value || null;
    const who = (document.getElementById('up-who') || {}).value || null;
    const ok = [...files].filter(f => /\.(pdf|csv|png|jpe?g|webp|heic)$/i.test(f.name) || /^image\/|pdf|csv/.test(f.type));
    if (ok.length < files.length) toast('Skipped files that aren\'t a PDF, CSV or photo');
    const items = ok.map(file => ({ name: file.name, file, want, who, status: 'working' }));
    S.uploads = items.concat(S.uploads).slice(0, 30);
    for (const u of items) await uploadOne(u);   // one at a time: the server reads each fully
  }
  app.addEventListener('change', e => {
    const el = e.target;
    if (el.id === 'up-file' && el.files.length) { uploadFiles(el.files); el.value = ''; return; }
    if (el.name === 'calc-tab') { S.calcTab = el.value; render(); return; }
  });
  app.addEventListener('input', e => {
    const el = e.target;
    if (!el.dataset || !el.dataset.calc) return;
    cin()[S.calcTab][el.dataset.calc] = el.type === 'checkbox' ? el.checked : el.value;
    clearTimeout(S.calcTimer);
    S.calcTimer = setTimeout(() => fillSlots(V.tools, S.ctx), 150);
  });
  app.addEventListener('submit', e => { if (e.target.id === 'calc-form') e.preventDefault(); });
  app.addEventListener('click', e => {
    const b = e.target.closest('[data-action="up-pw"]');
    if (!b) return;
    const u = S.uploads[+b.dataset.k];
    const pw = (document.getElementById(`up-pw-${b.dataset.k}`) || {}).value;
    if (u && u.file && pw) uploadOne(u, pw);
  });
  app.addEventListener('keydown', e => { const k = e.target.dataset && e.target.dataset.keyclick; if (k && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); const f = document.getElementById(k); if (f) f.click(); } });
  app.addEventListener('keydown', e => { if (e.key === 'Enter' && /^up-pw-/.test(e.target.id || '')) { e.preventDefault(); const b = e.target.parentElement.querySelector('button'); if (b) b.click(); } });
  for (const ev of ['dragenter', 'dragover']) app.addEventListener(ev, e => { const d = e.target.closest && e.target.closest('#up-drop'); if (d) { e.preventDefault(); d.classList.add('over'); } });
  app.addEventListener('dragleave', e => { const d = e.target.closest && e.target.closest('#up-drop'); if (d && !d.contains(e.relatedTarget)) d.classList.remove('over'); });
  app.addEventListener('drop', e => { const d = e.target.closest && e.target.closest('#up-drop'); if (!d) return; e.preventDefault(); d.classList.remove('over'); if (e.dataTransfer.files.length) uploadFiles(e.dataTransfer.files); });

  /* ---------- rendering ---------- */
  function fillSlots(view, ctx) {
    for (const el of app.querySelectorAll('[data-slot]')) {
      const fn = view.slots && view.slots[el.dataset.slot];
      if (fn) el.innerHTML = fn(ctx);
    }
    stackTables(app);
    if (view.charts) view.charts(ctx);
  }

  // Twelve pages in five sections: the top bar (a bottom bar on phones) picks the section,
  // the row under it picks the page.
  const GROUPS = [
    ['overview', [['overview', 'Overview']]],
    ['spend', [['spend', 'Spend']]],
    ['money', [['income', 'Income & tax'], ['budget', 'Budget'], ['accounts', 'Accounts']]],
    ['plan', [['plan', 'Plan'], ['goals', 'Goals'], ['future', 'Future'], ['roadmap', 'Roadmap']]],
    ['track', [['monitor', 'Monitor'], ['invest', 'Investments'], ['tools', 'Tools']]]
  ];
  function renderNav() {
    const g = GROUPS.find(([, pages]) => pages.some(([k]) => k === S.tab)) || GROUPS[0];
    document.querySelectorAll('#tabs a').forEach(a => {
      if (a.dataset.group === g[0]) a.setAttribute('aria-current', 'true'); else a.removeAttribute('aria-current');
    });
    const bar = document.getElementById('subtabs-bar');
    const sub = document.getElementById('subtabs');
    if (!bar || !sub) return;
    bar.hidden = g[1].length < 2;
    sub.innerHTML = g[1].map(([k, l]) => `<a href="#${k}"${k === S.tab ? ' aria-current="page"' : ''}>${esc(l)}</a>`).join('');
    const cur = sub.querySelector('[aria-current]');
    if (cur && sub.scrollWidth > sub.clientWidth) cur.scrollIntoView({ block: 'nearest', inline: 'center' });
  }

  // Phones: tables with four or more columns stack into label / value rows (CSS does the layout).
  function stackTables(root) {
    for (const t of root.querySelectorAll('table')) {
      const heads = [...t.querySelectorAll('thead th')].map(th => th.textContent.trim());
      const first = t.querySelector('tbody tr');
      const cols = heads.length || (first ? first.children.length : 0);
      if (cols < 4) continue;
      t.classList.add('stackable');
      if (!heads.length) continue;
      for (const tr of t.querySelectorAll('tbody tr, tfoot tr')) {
        [...tr.children].forEach((td, i) => { if (heads[i] && !td.hasAttribute('colspan')) td.dataset.label = heads[i]; });
      }
    }
  }

  function render() {
    const view = V[S.tab] || V.overview;
    fid = 0;
    for (const k of Object.keys(S.charts)) { S.charts[k].destroy(); delete S.charts[k]; }
    const ctx = compute();
    // Projections from a blank sheet would only show zeros and false 100% odds.
    const NEEDS_PAY = { future: ['Future', 'A year-by-year projection of your plan against your current path.'], roadmap: ['Roadmap', 'Life stages, big purchases and when work becomes optional.'] };
    if (NEEDS_PAY[S.tab] && !S.state.isExample && !(ctx.cur.tax.takeHome > 0)) {
      const [title, what] = NEEDS_PAY[S.tab];
      app.innerHTML = `<div class="page-head"><h1>${title}</h1><p>${what}</p></div>
        <div class="card"><p class="empty-chart">This needs your pay first. Add it on Income &amp; tax, then come back.</p>
        <div class="actions"><a class="btn primary" href="#income">Open Income &amp; tax</a><a class="btn" href="#overview">See the setup steps</a></div></div>`;
      renderNav();
      document.getElementById('juris').textContent = `${J()} · ${FP.RULES[J()].currency}`;
      return;
    }
    app.innerHTML = view.render(ctx);
    fillSlots(view, ctx);
    renderNav();
    const r = FP.RULES[J()];
    document.getElementById('juris').textContent = `${J()} · ${r.currency}`;
  }

  function update() {
    clearTimeout(S.timer);
    S.timer = setTimeout(() => {
      FP.save(S.state);
      const ctx = compute();
      fillSlots(V[S.tab] || V.overview, ctx);
    }, 120);
  }

  function commit(full) {
    FP.save(S.state);
    if (full) render(); else update();
  }

  /* ---------- events ---------- */
  // Inline errors: the message sits under the field, the field is marked aria-invalid,
  // and the last valid value stays in the plan until the input is fixed.
  function fieldError(el, msg) {
    if (!el) return;
    const host = el.closest('.affix, .quick-row, .link-row, .goal-add') || el;
    const id = el.dataset.errId || (el.dataset.errId = `${el.id || 'e' + Math.random().toString(36).slice(2, 8)}-err`);
    let box = document.getElementById(id);
    if (!msg) {
      el.removeAttribute('aria-invalid');
      if (box) box.remove();
      const d = (el.getAttribute('aria-describedby') || '').split(' ').filter(x => x && x !== id).join(' ');
      if (d) el.setAttribute('aria-describedby', d); else el.removeAttribute('aria-describedby');
      return;
    }
    if (!box) {
      box = document.createElement('span');
      box.className = 'err'; box.id = id;
      host.insertAdjacentElement('afterend', box);
      el.setAttribute('aria-describedby', `${el.getAttribute('aria-describedby') || ''} ${id}`.trim());
    }
    box.textContent = msg;
    el.setAttribute('aria-invalid', 'true');
  }
  const MAX_AMOUNT = 1e10;
  const fmtLimit = (n, kind) => (kind === 'pct' ? `${n}%` : Math.abs(n) >= 1000 ? Number(n).toLocaleString('en') : String(n));
  // Returns the parsed value, or undefined when the input is invalid (the error is shown inline).
  function readValue(el) {
    const kind = el.dataset.kind;
    if (kind === 'bool') return el.checked;
    if (kind === 'num' || kind === 'pct' || kind === 'm12') {
      if (el.type === 'range') return parseFloat(el.value);
      const raw = el.value.trim();
      let msg = '';
      const v = parseFloat(raw);
      if (raw === '' && el.validity && el.validity.badInput) msg = 'Enter a number, like 45000';
      else if (raw !== '' && !isFinite(v)) msg = 'Enter a number, like 45000';
      else if (raw !== '') {
        const min = el.min !== '' ? +el.min : null;
        const max = el.max !== '' ? +el.max : (kind === 'pct' ? null : MAX_AMOUNT);
        if (min != null && v < min) msg = min === 0 ? 'Can\'t be negative' : `Use ${fmtLimit(min, kind)} or more`;
        else if (max != null && v > max) msg = max === MAX_AMOUNT ? 'That looks too large. Check the number of digits.' : `Use ${fmtLimit(max, kind)} or less`;
      }
      fieldError(el, msg);
      if (msg) return undefined;
      const n = raw === '' ? 0 : v;
      return kind === 'pct' ? n / 100 : kind === 'm12' ? n * 12 : n;
    }
    return el.value;
  }

  function onEdit(e) {
    const el = e.target;
    if (el.dataset.path || el.dataset.list) S.state.isExample = false;
    if (el.dataset.path) {
      const val = readValue(el);
      if (val === undefined) return;
      set(el.dataset.path, val);
      if (el.type === 'range') {
        const out = el.parentElement.querySelector('output');
        if (out) out.textContent = fmtSlider(+el.value, el.dataset.fmt);
      }
      if (el.dataset.path === 'profile.jurisdiction' || el.dataset.path === 'household.couple') {
        if (e.type === 'change') commit(true);
        return;
      }
      if (el.dataset.full && e.type === 'change') { commit(true); return; }
      update();
    } else if (el.dataset.list) {
      const item = S.state[el.dataset.list].find(x => x.id === el.dataset.id);
      if (!item) return;
      const val = el.dataset.kind ? readValue(el) : el.value;
      if (val === undefined) return;
      item[el.dataset.field] = val;
      update();
    }
  }
  app.addEventListener('input', onEdit);
  // Form fields outside the plan (log, goal, check-in) clear their error as soon as you type.
  app.addEventListener('input', e => { const t = e.target; if (t.getAttribute && t.getAttribute('aria-invalid') && !t.dataset.path && !t.dataset.list) fieldError(t, ''); });
  app.addEventListener('input', e => {
    if (e.target.id !== 'q-text') return;
    const el = document.getElementById('q-preview');
    const q = quickPreview(e.target.value);
    if (!el) return;
    el.innerHTML = q.amount > 0
      ? `<strong>${m(q.amount, 2)}</strong> → ${esc(itemName(q.expenseId))}${couple() ? ` · paid by ${esc(q.by === 'b' ? N(1) : N(0))}` : ''} · ${esc(fmtDay(q.date))}${q.expenseId ? '' : ' <span class="muted">(tap an item below to file it)</span>'}`
      : 'Start with an amount, like “12.50 lunch”.';
  });
  // Keep a goal's editor open across re-renders, so you can change several fields in a row.
  app.addEventListener('toggle', e => {
    const d = e.target;
    if (d.dataset && d.dataset.goalEdit) S.openGoal = d.open ? d.dataset.goalEdit : (S.openGoal === d.dataset.goalEdit ? null : S.openGoal);
  }, true);
  app.addEventListener('change', e => {
    const el = e.target;
    if (el.name === 'q-by') { setBy(el.value); return; }
    if (el.dataset.cmp) { S['cmp' + el.dataset.cmp] = el.value; render(); return; }
    if (el.name === 'pay-period') { S.period = el.value; fillSlots(V.income, S.ctx); return; }
    if (el.dataset.payday) {
      const first = document.getElementById('pd-1').value, second = document.getElementById('pd-2').value;
      if (first === second) document.getElementById('pd-2').value = '0';
      FP.setPaydays(S.state, first, first === second ? 0 : second);
      S.period = null;
      commit(true);
      toast(`Paydays: ${FP.paydaysText(S.state.settings.paydays)}`);
      return;
    }
    if (el.id === 'r-file' && el.files && el.files[0]) { handleReceipt(el.files[0]); el.value = ''; return; }
    if (el.id === 'merge-file' && el.files && el.files[0]) {
      el.files[0].text().then(txt => {
        const parsed = JSON.parse(txt);
        if (!parsed || !parsed.profile) throw new Error('not a backup');
        const before = (S.state.transactions || []).length;
        loadState(FP.normalize(FP.mergeStates(S.state, parsed)));
        toast(`Merged: ${(S.state.transactions || []).length - before} new entries`);
      }).catch(() => toast('That file is not a Surplus file. Use the one /export sends.'));
      el.value = '';
      return;
    }
    if (el.dataset.goal) {
      const g = (S.state.goals || []).find(x => x.id === el.dataset.goal);
      if (!g) return;
      const f = el.dataset.goalField;
      g[f] = ['target', 'startSaved'].includes(f) ? Math.max(0, parseFloat(el.value) || 0) : (el.value || (f === 'name' ? g.name : null));
      if (f === 'url') {
        if (g.url && !/^https?:\/\//i.test(g.url)) g.url = 'https://' + g.url;
        g.site = g.url ? shopOf(g.url) : null;
        if (!g.url) { delete g.price; delete g.priceAt; delete g.priceHistory; }
      }
      S.state.isExample = false;
      S.state.updatedAt = new Date().toISOString();
      commit(true);
      return;
    }
    if (el.dataset.stmtAcct) {
      const v = el.value;
      if (!v) return;
      const x = (S.state.statements || []).find(z => z.id === el.dataset.stmtAcct);
      const r = FP.linkStatementAccount(S.state, el.dataset.stmtAcct, v === 'new' ? null : v, { newName: v === 'new' && x ? `${x.bank || 'Bank'}${x.card ? ' card' : ''}${x.last4 ? ` ••${x.last4}` : ''}` : null, today: FP.localParts().date });
      commit(true);
      if (r) toast(r.applied ? `${r.account.name}: balance set to ${m(r.applied.to, 2)}` : `Linked to ${r.account.name}`);
      return;
    }
    if (el.dataset.stmtItem) {
      const x = (S.state.statements || []).find(z => z.txns.some(t => t.id === el.dataset.stmtItem));
      if (x) { FP.setStatementItem(S.state, x.id, el.dataset.stmtItem, el.value); FP.save(S.state); }
      return;
    }
    if (el.dataset.tx) {
      const t = (S.state.transactions || []).find(x => x.id === el.dataset.tx);
      if (t) { t[el.dataset.txField] = el.value || null; S.state.updatedAt = new Date().toISOString(); commit(false); }
    }
  });
  app.addEventListener('change', e => { if (e.target.tagName === 'SELECT' || e.target.type === 'checkbox' || e.target.dataset.full) onEdit(e); });

  function loadState(s, msg) {
    S.state = s;
    FP.save(S.state);
    render();
    if (msg) toast(msg);
  }

  function backupText() { return JSON.stringify(S.state, null, 2); }

  app.addEventListener('click', e => {
    const btn = e.target.closest('[data-action]');
    if (!btn) return;
    const a = btn.dataset.action;
    const st = S.state;
    if (a === 'add-expense') { st.expenses.push({ id: FP.newId(), name: 'New item', monthly: 0, type: 'flexible', owner: 'joint' }); commit(true); focusLast('[data-list="expenses"][data-field="name"]'); }
    if (a === 'del-expense') { st.expenses = st.expenses.filter(x => x.id !== btn.dataset.id); commit(true); }
    if (a === 'add-account') { st.accounts.push({ id: FP.newId(), name: 'New account', kind: 'cash', balance: 0, rate: 0, owner: 'joint' }); commit(true); focusLast('[data-list="accounts"][data-field="name"]'); }
    if (a === 'del-account') { st.accounts = st.accounts.filter(x => x.id !== btn.dataset.id); commit(true); }
    if (a === 'del-snap') { st.snapshots = st.snapshots.filter(x => x.date !== btn.dataset.date); commit(true); toast('Check-in deleted'); }
    if (a === 'load-ph') loadState(FP.coupleFor('PH'), 'Loaded the couple example');
    if (a === 'load-ph-single') { const x = FP.coupleFor('PH'); x.household.couple = false; loadState(x, 'Loaded the single example'); }
    if (a === 'blank') { const b = FP.blank('PH'); b.household.couple = couple(); loadState(b, 'Blank sheet ready. Start with Income & tax.'); }
    if (a === 'copy-backup') {
      const text = backupText();
      const box = document.getElementById('import-box');
      Promise.resolve().then(() => navigator.clipboard.writeText(text)).then(() => toast('Backup copied'), () => {
        box.value = text; box.focus(); box.select(); toast('Select-all and copy the text in the box');
      });
    }
    if (a === 'download-backup' || a === 'file-for-bot') {
      saveFile(`surplus-${new Date().toISOString().slice(0, 10)}.json`, backupText()).then(ok => {
        if (ok) toast(a === 'file-for-bot' ? 'Saved. Upload it in Discord with /sync' : 'Backup saved');
      });
    }
    if (a === 'q-chip') {
      const typed = (document.getElementById('q-text') || {}).value || '';
      S.qCategory = S.qCategory === btn.dataset.id ? null : btn.dataset.id;
      render();
      const q = document.getElementById('q-text');
      if (q) { q.value = typed; q.focus(); q.dispatchEvent(new Event('input', { bubbles: true })); }
    }
    if (a === 'del-tx') {
      const t = (st.transactions || []).find(x => x.id === btn.dataset.id);
      FP.removeTransaction(st, btn.dataset.id); commit(false);
      toast(t ? `Deleted ${m(t.amount, 2)}` : 'Deleted');
    }
    if (a === 'goal-add') {
      const el = document.getElementById(`ga-${btn.dataset.id}`);
      const amt = parseFloat(el && el.value);
      if (!amt) { fieldError(el, 'Enter an amount (negative to take money out)'); if (el) el.focus(); return; }
      const r = FP.addToGoal(st, btn.dataset.id, amt, { by: getBy(), source: 'app' });
      st.isExample = false;
      commit(true);
      const g = st.goals.find(x => x.id === btn.dataset.id);
      toast(r && r.milestones.length ? (r.milestones[0] >= 1 ? `🎉 ${g.name} reached!` : `${g.name}: ${Math.round(r.milestones[0] * 100)}% there`) : `Added ${m(amt, 2)} to ${g.name}`);
    }
    if (a === 'goal-undo') { st.goalTx = (st.goalTx || []).filter(t => t.id !== btn.dataset.id); st.deletedTx = (st.deletedTx || []).concat(btn.dataset.id); commit(true); toast('Removed'); }
    if (a === 'goal-up' || a === 'goal-down') {
      const list = FP.sortedGoals(st);
      const i = list.findIndex(g => g.id === btn.dataset.id);
      const j2 = a === 'goal-up' ? i - 1 : i + 1;
      if (i >= 0 && list[j2]) { list.splice(j2, 0, list.splice(i, 1)[0]); list.forEach((g, k) => { g.priority = k + 1; }); commit(true); }
    }
    if (a === 'goal-read-link') {
      const el = document.getElementById('g-url'), hint = document.getElementById('g-url-hint');
      let url = el.value.trim();
      if (!url) { fieldError(el, 'Paste a product link first'); el.focus(); return; }
      if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
      if (!(FP.syncState && FP.syncState.on && FP.syncProduct)) { hint.textContent = 'Reading prices needs the bot: open this page from your /link, or paste the link in Discord. You can still type the price; the link is saved.'; return; }
      btn.disabled = true; hint.textContent = 'Reading the listing…';
      FP.syncProduct(url).then(r => {
        S.linkRead = Object.assign({}, r, { url });
        const nm = document.getElementById('g-name'), tg = document.getElementById('g-target');
        if (r.title && !nm.value) nm.value = r.title.slice(0, 40);
        if (r.price > 0 && !r.foreign) tg.value = r.price;
        hint.textContent = r.price > 0 && !r.foreign ? `${m(r.price, 2)} on ${r.site || 'the shop'}. Check it, then add the goal; the bot re-checks the price daily.`
          : r.foreign ? `The price is in ${r.foreign}: type the peso amount.` : `Couldn't read the price${r.error ? ` (${r.error})` : ''}. Type it in; the link is still saved.`;
      }).catch(() => { hint.textContent = 'Couldn\'t reach the bot to read the link. Type the price in; the link is still saved.'; })
        .finally(() => { btn.disabled = false; });
      return;
    }
    if (a === 'days-month') { S.daysBack = +btn.dataset.k || 0; render(); return; }
    if (a === 'ev-add') { st.lifeEvents = (st.lifeEvents || []).concat([FP.newLifeEvent(btn.dataset.kind)]); commit(true); return; }
    if (a === 'ev-del') { st.lifeEvents = (st.lifeEvents || []).filter(x => x.id !== btn.dataset.id); commit(true); return; }
    if (a === 'jarvis-plan') { S.jarvisPlan = btn.dataset.name; render(); return; }
    if (a === 'stmt-open') { S.stmt = btn.dataset.id; render(); return; }
    if (a === 'stmt-add' || a === 'stmt-skip') {
      const ids = [...document.querySelectorAll('[data-stmt-tx]:checked')].map(x => x.dataset.stmtTx);
      if (!ids.length) { toast('Tick the ones to change first'); return; }
      S.stmt = btn.dataset.id;
      if (a === 'stmt-add') { const r = FP.approveStatement(st, btn.dataset.id, { ids }); commit(true); toast(`Added ${r.added.length} to spending (${m(r.total)})`); }
      else { const n = FP.setStatementStatus(st, btn.dataset.id, ids, 'skipped'); commit(true); toast(`${n} marked not spending`); }
      return;
    }
    if (a === 'stmt-del') {
      if (!confirm('Delete this statement? Spending already added from it stays.')) return;
      FP.removeStatement(st, btn.dataset.id); S.stmt = null; commit(true); toast('Statement deleted'); return;
    }
    if (a === 'slip-ok') { FP.updatePayslip(st, btn.dataset.id, { confirmed: true }); commit(true); toast('Payslip confirmed'); return; }
    if (a === 'slip-del') { FP.removePayslip(st, btn.dataset.id); commit(true); toast('Payslip deleted'); return; }
    if (a === 'slip-salary') {
      const c = FP.salaryCheck(st, btn.dataset.who);
      if (c && c.off) { (btn.dataset.who === 'b' ? st.partner : st.income).salary = Math.round(c.fromSlip * 12 * 100) / 100; commit(true); toast('Salary updated from the payslip'); }
      return;
    }
    if (a === 'future-who') { S.futureWho = btn.dataset.who || null; render(); return; }
    if (a === 'unwatch') {
      e.stopPropagation();
      INV().watchlist = INV().watchlist.filter(x => x.toUpperCase() !== btn.dataset.sym.toUpperCase()); commit(true);
      return;
    }
    if (a === 'invest-pick') { S.investSel = btn.dataset.sym; fillSlots(V.invest, S.ctx); return; }
    if (a === 'market-refresh') { ensureMarket(true); fillSlots(V.invest, S.ctx); return; }
    if (a === 'del-holding') { INV().holdings = INV().holdings.filter(h => h.id !== btn.dataset.id); commit(true); return; }
    if (a === 'use-strategy') {
      st.settings.goalStrategy = btn.dataset.k; commit(true); toast(`Using: ${FP.STRATEGIES[btn.dataset.k].label}`);
      return;
    }
    if (a === 'goal-apply-date' || a === 'goal-apply-target') {
      const g = (st.goals || []).find(x => x.id === btn.dataset.id);
      if (!g) return;
      if (a === 'goal-apply-date') g.date = btn.dataset.v; else g.target = +btn.dataset.v;
      st.updatedAt = new Date().toISOString(); commit(true); toast(`${g.name} updated`);
      return;
    }
    if (a === 'goal-retarget') {
      const g = (st.goals || []).find(x => x.id === btn.dataset.id);
      if (g && g.price > 0) { g.target = g.price; commit(true); toast(`Target set to ${m(g.price)}`); }
      return;
    }
    if (a === 'goal-del') {
      if (S.confirmDel !== btn.dataset.id) { S.confirmDel = btn.dataset.id; fillSlots(V.goals, S.ctx); const d = document.querySelector(`[data-action="goal-del"][data-id="${btn.dataset.id}"]`); if (d) d.closest('details').open = true; return; }
      S.confirmDel = null; FP.removeGoal(st, btn.dataset.id); commit(true); toast('Goal deleted');
    }
    if (a === 'tx-more') { S.showAllTx = !S.showAllTx; fillSlots(V.spend, S.ctx); }
    if (a === 'r-cancel') { const p = document.getElementById('r-panel'); if (p) { p.hidden = true; p.innerHTML = ''; } }
    if (a === 'r-save') {
      const amount = parseFloat(document.getElementById('r-amount').value);
      if (!(amount > 0)) { const ra = document.getElementById('r-amount'); fieldError(ra, 'Enter the total first'); ra.focus(); return; }
      const tx = FP.addTransaction(st, { amount, date: document.getElementById('r-date').value || todayISO(), expenseId: document.getElementById('r-item').value || null,
        note: document.getElementById('r-merchant').value.trim(), by: getBy(), source: 'receipt' });
      afterLog(tx);
    }
    if (a === 'import-backup') {
      const box = document.getElementById('import-box');
      try {
        const parsed = JSON.parse(box.value);
        if (!parsed || typeof parsed !== 'object' || !parsed.profile) throw new Error('missing profile');
        loadState(FP.normalize(parsed), 'Backup restored');
      } catch (err) { toast('That text is not a Surplus backup. Paste the whole backup, including the braces.'); }
    }
  });

  function afterLog(tx) {
    S.state.isExample = false;
    const sm = FP.monthSummary(S.state, tx.date.slice(0, 7), todayISO());
    const it = sm.items.find(x => x.id === tx.expenseId);
    commit(true);
    let msg = `Logged ${m(tx.amount, 2)} to ${itemName(tx.expenseId)}`;
    if (it && it.target) msg += it.spent > it.target ? ` · ${m(it.spent - it.target)} over target` : ` · ${m(it.target - it.spent)} left`;
    toast(msg);
    const q = document.getElementById('q-text'); if (q) q.focus();
  }

  app.addEventListener('submit', e => {
    if (e.target.id === 'watch-form') {
      e.preventDefault();
      const sym = document.getElementById('watch-sym').value.trim().toUpperCase().replace(/^PSE:/, '');
      if (!/^[\^A-Z0-9.=\-]{1,20}$/.test(sym)) { const ws = document.getElementById('watch-sym'); fieldError(ws, 'Type a symbol like BDO, VOO or AAPL'); ws.focus(); return; }
      if (!INV().watchlist.map(x => x.toUpperCase()).includes(sym)) INV().watchlist.push(sym);
      S.investSel = sym; commit(true); ensureMarket(true);
      return;
    }
    if (e.target.id === 'hold-form') {
      e.preventDefault();
      const sym = document.getElementById('h-sym').value.trim().toUpperCase().replace(/^PSE:/, '');
      const shares = parseFloat(document.getElementById('h-shares').value);
      if (!sym || !(shares > 0)) { const he = document.getElementById(sym ? 'h-shares' : 'h-sym'); fieldError(he, sym ? 'Enter how many shares' : 'Enter a symbol'); he.focus(); return; }
      const ow = document.getElementById('h-owner');
      INV().holdings.push({ id: FP.newId(), symbol: sym, shares, cost: parseFloat(document.getElementById('h-cost').value) || 0, owner: ow ? ow.value : 'joint' });
      commit(true); ensureMarket(true);
      return;
    }
    if (e.target.id === 'quick') {
      e.preventDefault();
      const input = document.getElementById('q-text');
      const q = quickPreview(input.value);
      if (!(q.amount > 0)) { fieldError(input, 'Start with an amount, like “12.50 lunch”'); input.focus(); return; }
      fieldError(input, '');
      const tx = FP.addTransaction(S.state, { amount: q.amount, date: q.date, expenseId: q.expenseId, by: q.by, note: q.note, source: 'quick' });
      S.qCategory = null;
      afterLog(tx);
      return;
    }
    if (e.target.id === 'goal-form') {
      e.preventDefault();
      const name = document.getElementById('g-name').value.trim();
      const target = parseFloat(document.getElementById('g-target').value);
      fieldError(document.getElementById('g-name'), name ? '' : 'Give the goal a name');
      fieldError(document.getElementById('g-target'), target > 0 ? '' : 'Enter a target above zero');
      if (!name || !(target > 0)) { document.getElementById(name ? 'g-target' : 'g-name').focus(); return; }
      const ownerEl = document.getElementById('g-owner');
      let url = document.getElementById('g-url').value.trim();
      if (url && !/^https?:\/\//i.test(url)) url = 'https://' + url;
      const read = S.linkRead && S.linkRead.url === url ? S.linkRead : null;
      FP.addGoal(S.state, Object.assign({ name, target, date: document.getElementById('g-date').value || null, importance: (document.getElementById('g-imp') || {}).value || 'want',
        startSaved: Math.max(0, parseFloat(document.getElementById('g-saved').value) || 0), owner: ownerEl ? ownerEl.value : 'joint' },
        url ? { url, site: (read && read.site) || shopOf(url), image: read && read.image || null } : {},
        read && read.price > 0 && !read.foreign ? { price: read.price, priceAt: new Date().toISOString(), priceHistory: [{ date: todayISO(), price: read.price }] } : {}));
      S.linkRead = null;
      S.state.isExample = false;
      commit(true);
      toast(`Added ${name}`);
      return;
    }
    if (e.target.id !== 'checkin') return;
    e.preventDefault();
    const st = S.state;
    const date = document.getElementById('ck-date').value;
    if (!/^\d{4}-\d{2}$/.test(date)) { const cd = document.getElementById('ck-date'); fieldError(cd, 'Pick a month for the check-in'); cd.focus(); return; }
    for (const a of st.accounts) {
      const el = document.getElementById(`ck-a-${a.id}`);
      if (el) a.balance = Math.max(0, parseFloat(el.value) || 0);
    }
    const spending = {};
    for (const k of ['essential', 'lifestyle', 'flexible']) spending[k] = Math.max(0, parseFloat(document.getElementById(`ck-s-${k}`).value) || 0);
    st.snapshots = st.snapshots.filter(s => s.date !== date);
    st.snapshots.push(FP.snapshotFor(st, date, spending));
    st.snapshots.sort((x, y) => x.date.localeCompare(y.date));
    commit(true);
    toast(`Check-in for ${fmtMonth(date)} saved`);
  });

  function focusLast(sel) {
    const els = app.querySelectorAll(sel);
    const el = els[els.length - 1];
    if (el) { el.focus(); el.select(); }
  }

  /* ---------- routing & theme ---------- */
  function route() {
    const h = location.hash.replace('#', '');
    S.tab = V[h] ? h : 'overview';
    render();
    window.scrollTo(0, 0);
  }
  window.addEventListener('hashchange', route);
  try {
    window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => render());
    new MutationObserver(() => render()).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  } catch (e) { /* older browsers */ }

  if (FP.startSync) {
    FP.startSync(() => S.state, merged => {
      S.state = FP.normalize(merged);
      FP.save(S.state, { quiet: true });
      const ctx = compute();
      fillSlots(V[S.tab] || V.overview, ctx);
    });
    FP.onSaved = () => FP.pushSync && FP.pushSync(S.state);
  }

  route();
})(globalThis.FP);
