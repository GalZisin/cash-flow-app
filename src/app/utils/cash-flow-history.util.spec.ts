import { CashFlowHistory, CashFlowMonthSnapshot } from './cash-flow-history.util';
import { ExpenseCategory } from '../models/expense-category.model';

function makeMonth(income: number, amount = 1000): CashFlowMonthSnapshot {
  return {
    rowColor: null,
    month: '2026-10-01T00:00:00.000Z',
    startingBalance: 5000,
    income,
    mortgagePayment: 0,
    loanPayment: 0,
    manualLoanPayment: 0,
    installmentsPayment: 0,
    additionalIncomes: [],
    regularExpenses: [{ description: 'Food', amount, category: ExpenseCategory.FOOD }],
    specialExpenses: [],
    endingBalance: 5000 + income - amount
  };
}

describe('CashFlowHistory', () => {
  it('starts clean and ignores no-op pushes', () => {
    const history = new CashFlowHistory();
    history.reset([makeMonth(10000)]);

    expect(history.canUndo).toBeFalse();
    expect(history.canRedo).toBeFalse();
    expect(history.isDirty()).toBeFalse();

    expect(history.push([makeMonth(10000)])).toBeFalse();
    expect(history.canUndo).toBeFalse();
  });

  it('supports undo, redo, dirty detection and clears redo on new edit', () => {
    const history = new CashFlowHistory();
    history.reset([makeMonth(10000)]);

    expect(history.push([makeMonth(12000)])).toBeTrue();
    expect(history.canUndo).toBeTrue();
    expect(history.canRedo).toBeFalse();
    expect(history.isDirty()).toBeTrue();

    expect(history.push([makeMonth(15000)])).toBeTrue();
    expect(history.undoCount).toBe(2);

    const back1 = history.undo()!;
    expect(back1[0].income).toBe(12000);
    expect(history.canRedo).toBeTrue();
    expect(history.isDirty()).toBeTrue();

    const back0 = history.undo()!;
    expect(back0[0].income).toBe(10000);
    expect(history.canUndo).toBeFalse();
    expect(history.isDirty()).toBeFalse(); // back to baseline -> clean!

    const forward = history.redo()!;
    expect(forward[0].income).toBe(12000);
    expect(history.isDirty()).toBeTrue();

    // New edit clears redo stack
    history.push([makeMonth(18000)]);
    expect(history.canRedo).toBeFalse();
  });

  it('markSaved clears dirty state while preserving undo capability', () => {
    const history = new CashFlowHistory();
    history.reset([makeMonth(10000)]);
    history.push([makeMonth(13000)]);

    expect(history.isDirty()).toBeTrue();
    history.markSaved();
    expect(history.isDirty()).toBeFalse();
    expect(history.canUndo).toBeTrue();

    // Undoing after save becomes dirty relative to the saved baseline
    history.undo();
    expect(history.isDirty()).toBeTrue();
  });

  it('caps history length at maxHistory', () => {
    const history = new CashFlowHistory(3);
    history.reset([makeMonth(1000)]);
    history.push([makeMonth(2000)]);
    history.push([makeMonth(3000)]);
    history.push([makeMonth(4000)]);
    history.push([makeMonth(5000)]);

    expect(history.undoCount).toBe(3);
  });

  it('detects uncommitted candidate edits as dirty', () => {
    const history = new CashFlowHistory();
    history.reset([makeMonth(10000)]);

    expect(history.isDirty([makeMonth(10500)])).toBeTrue();
    expect(history.isDirty([makeMonth(10000)])).toBeFalse();
  });
});
