import { ExpenseItem, normalizeExpenseItem } from '../models/expense.model';

export interface CashFlowIncomeSnapshot {
  description: string;
  amount: number;
}

export interface CashFlowMonthSnapshot {
  rowColor: string | null;
  month: string;
  startingBalance: number;
  income: number;
  mortgagePayment: number;
  loanPayment: number;
  manualLoanPayment: number;
  installmentsPayment: number;
  additionalIncomes: CashFlowIncomeSnapshot[];
  regularExpenses: ExpenseItem[];
  specialExpenses: ExpenseItem[];
  endingBalance: number;
}

function cloneMonth(m: CashFlowMonthSnapshot): CashFlowMonthSnapshot {
  return {
    rowColor: m.rowColor ?? null,
    month: String(m.month),
    startingBalance: Number(m.startingBalance) || 0,
    income: Number(m.income) || 0,
    mortgagePayment: Number(m.mortgagePayment) || 0,
    loanPayment: Number(m.loanPayment) || 0,
    manualLoanPayment: Number(m.manualLoanPayment) || 0,
    installmentsPayment: Number(m.installmentsPayment) || 0,
    additionalIncomes: (m.additionalIncomes ?? []).map(a => ({
      description: String(a.description ?? ''),
      amount: Number(a.amount) || 0
    })),
    regularExpenses: (m.regularExpenses ?? []).map(normalizeExpenseItem),
    specialExpenses: (m.specialExpenses ?? []).map(normalizeExpenseItem),
    endingBalance: Number(m.endingBalance) || 0
  };
}

export function cloneCashFlowSnapshot(months: CashFlowMonthSnapshot[]): CashFlowMonthSnapshot[] {
  return (months ?? []).map(cloneMonth);
}

/** Canonical string key used to compare snapshots for equality and dirty state. */
export function serializeCashFlowSnapshot(months: CashFlowMonthSnapshot[]): string {
  return JSON.stringify(cloneCashFlowSnapshot(months));
}

/**
 * Bounded Undo/Redo stack + saved-baseline dirty tracker for the cash flow table.
 */
export class CashFlowHistory {
  private past: CashFlowMonthSnapshot[][] = [];
  private future: CashFlowMonthSnapshot[][] = [];
  private present: CashFlowMonthSnapshot[] | null = null;
  private presentKey = '';
  private baselineKey = '';

  constructor(private readonly maxHistory = 50) {}

  get canUndo(): boolean {
    return this.past.length > 0;
  }

  get canRedo(): boolean {
    return this.future.length > 0;
  }

  get undoCount(): number {
    return this.past.length;
  }

  get redoCount(): number {
    return this.future.length;
  }

  get current(): CashFlowMonthSnapshot[] | null {
    return this.present ? cloneCashFlowSnapshot(this.present) : null;
  }

  /** Initializes history with a clean baseline (used after initial load). */
  reset(initial: CashFlowMonthSnapshot[]): void {
    const cloned = cloneCashFlowSnapshot(initial);
    const key = serializeCashFlowSnapshot(cloned);
    this.past = [];
    this.future = [];
    this.present = cloned;
    this.presentKey = key;
    this.baselineKey = key;
  }

  /** Records a new snapshot if it differs from the current one; clears the redo stack. */
  push(next: CashFlowMonthSnapshot[]): boolean {
    const cloned = cloneCashFlowSnapshot(next);
    const key = serializeCashFlowSnapshot(cloned);

    if (this.present === null) {
      this.present = cloned;
      this.presentKey = key;
      this.baselineKey = key;
      return false;
    }

    if (key === this.presentKey) {
      return false;
    }

    this.past.push(this.present);
    if (this.past.length > this.maxHistory) {
      this.past.shift();
    }
    this.present = cloned;
    this.presentKey = key;
    this.future = [];
    return true;
  }

  undo(): CashFlowMonthSnapshot[] | null {
    if (!this.past.length || this.present === null) return null;
    this.future.push(this.present);
    const prev = this.past.pop()!;
    this.present = prev;
    this.presentKey = serializeCashFlowSnapshot(prev);
    return cloneCashFlowSnapshot(prev);
  }

  redo(): CashFlowMonthSnapshot[] | null {
    if (!this.future.length || this.present === null) return null;
    this.past.push(this.present);
    const next = this.future.pop()!;
    this.present = next;
    this.presentKey = serializeCashFlowSnapshot(next);
    return cloneCashFlowSnapshot(next);
  }

  markSaved(saved?: CashFlowMonthSnapshot[]): void {
    if (saved) {
      const cloned = cloneCashFlowSnapshot(saved);
      const key = serializeCashFlowSnapshot(cloned);
      this.present = cloned;
      this.presentKey = key;
      this.baselineKey = key;
    } else {
      this.baselineKey = this.presentKey;
    }
  }

  isDirty(currentCandidate?: CashFlowMonthSnapshot[]): boolean {
    if (this.present === null) return false;
    const key = currentCandidate
      ? serializeCashFlowSnapshot(currentCandidate)
      : this.presentKey;
    return key !== this.baselineKey;
  }
}
