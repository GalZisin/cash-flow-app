const { test } = require('node:test');
const assert = require('node:assert/strict');
const budgetService = require('../services/budget.service');
const conversationsRepository = require('../repositories/conversations.repository');
const conversationsRouter = require('../routes/conversations.routes');

test('budgetService.getDefaultSettings includes all 16 client expense categories', () => {
    const defaults = budgetService.getDefaultSettings();
    for (const cat of ['DINING_OUT', 'HOME_IMPROVEMENT', 'FURNITURE', 'APPLIANCES', 'FOOD', 'OTHER']) {
        assert.ok(Object.prototype.hasOwnProperty.call(defaults, cat), `missing default category ${cat}`);
    }
    assert.equal(Object.keys(defaults).length, 16);
});

test('budgetService.buildMonthlyBudget includes spent categories absent from settings in categories and totalSpent', () => {
    const settings = { FOOD: 3000 };
    const spentByCategory = { FOOD: 1000, DINING_OUT: 450, HOME_IMPROVEMENT: 1200 };

    const result = budgetService.buildMonthlyBudget('2026-10', settings, spentByCategory);

    assert.equal(result.totalBudget, 3000);
    assert.equal(result.totalSpent, 2650);
    assert.equal(result.totalRemaining, 350);

    const dining = result.categories.find(c => c.category === 'DINING_OUT');
    assert.ok(dining, 'DINING_OUT should appear even without a configured limit');
    assert.equal(dining.monthlyLimit, 0);
    assert.equal(dining.spent, 450);
    assert.equal(dining.isOverBudget, false);
});

test('budgetService.validateSettings rejects non-finite values', () => {
    assert.throws(() => budgetService.validateSettings({ FOOD: Number.NaN }), /Invalid budget value/);
    assert.throws(() => budgetService.validateSettings({ FOOD: -1 }), /Invalid budget value/);
});

test('POST /api/conversations keeps the repository-persisted UUID instead of overriding it', async (t) => {
    t.mock.method(conversationsRepository, 'create', async (conv) => ({ ...conv }));

    const postLayer = conversationsRouter.stack.find(
        (layer) => layer.route && layer.route.path === '/' && layer.route.methods.post
    );
    assert.ok(postLayer, 'POST / handler should exist');

    let payload;
    const req = { body: { title: 'My Chat', messages: [] } };
    const res = {
        status() { return this; },
        json(body) { payload = body; return this; }
    };

    await new Promise((resolve, reject) => {
        postLayer.route.stack[0].handle(req, res, (err) => (err ? reject(err) : resolve()));
        setImmediate(resolve);
    });

    assert.match(payload.id, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i);
});
