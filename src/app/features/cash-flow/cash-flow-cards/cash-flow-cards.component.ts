import {
  Component,
  Input,
  Output,
  EventEmitter,
  inject,
  signal,
  computed,
  OnInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef
} from '@angular/core';
import { CommonModule, DecimalPipe, DatePipe } from '@angular/common';
import { ReactiveFormsModule, FormArray, FormGroup, FormControl } from '@angular/forms';
import { TranslateModule } from '@ngx-translate/core';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatMenuModule } from '@angular/material/menu';
import { MatInputModule } from '@angular/material/input';
import { MatSelectModule } from '@angular/material/select';
import { InstallmentService } from '../../../services/installment.service';
import { ExpenseCategorySelectorComponent } from '../expense-category-selector/expense-category-selector.component';
import { rowColorKey, RowColorKey } from '../../../utils/cash-flow-export.util';

export interface CardColorOption {
  labelKey: string;
  value: string;
}

@Component({
  selector: 'app-cash-flow-cards',
  standalone: true,
  imports: [
    CommonModule,
    ReactiveFormsModule,
    TranslateModule,
    MatButtonModule,
    MatIconModule,
    MatTooltipModule,
    MatMenuModule,
    MatInputModule,
    MatSelectModule,
    ExpenseCategorySelectorComponent
  ],
  providers: [DecimalPipe, DatePipe],
  templateUrl: './cash-flow-cards.component.html',
  styleUrl: './cash-flow-cards.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class CashFlowCardsComponent implements OnInit {
  @Input({ required: true }) months!: FormArray;
  @Input() focusedField: Record<string, boolean> = {};

  @Output() calculate = new EventEmitter<void>();
  @Output() duplicate = new EventEmitter<number>();
  @Output() deleteExpense = new EventEmitter<{ monthIndex: number; expenseIndex: number; type: string }>();
  @Output() addExpense = new EventEmitter<{ monthIndex: number; type: string }>();
  @Output() colorRow = new EventEmitter<{ monthCtrl: any; index: number }>();
  @Output() loanChange = new EventEmitter<number>();
  @Output() commitHistory = new EventEmitter<void>();
  @Output() dirtyChange = new EventEmitter<void>();

  private installmentService = inject(InstallmentService);
  private decimalPipe = inject(DecimalPipe);
  private cdr = inject(ChangeDetectorRef);

  readonly currentIndex = signal<number>(0);
  readonly slideAnimation = signal<'slide-left' | 'slide-right' | null>(null);

  readonly ROW_COLORS: CardColorOption[] = [
    { labelKey: 'CASH_FLOW.COLOR_RED', value: '#fee2e2' },
    { labelKey: 'CASH_FLOW.COLOR_YELLOW', value: '#fef9c3' },
    { labelKey: 'CASH_FLOW.COLOR_GREEN', value: '#dcfce7' }
  ];

  rowColorKey(hexColor: string | null | undefined): RowColorKey | null {
    return rowColorKey(hexColor);
  }

  // Touch swipe state
  private touchStartX = 0;
  private touchStartY = 0;
  private touchEndX = 0;
  private touchEndY = 0;
  private readonly minSwipeDistance = 45;

  ngOnInit(): void {
    this.goToCurrentMonth();
  }

  refresh(): void {
    const maxIndex = Math.max(0, (this.months?.length ?? 1) - 1);
    if (this.currentIndex() > maxIndex) {
      this.currentIndex.set(maxIndex);
    } else if (this.currentIndex() < 0) {
      this.currentIndex.set(0);
    }
    this.cdr.markForCheck();
  }

  get currentMonthCtrl(): FormGroup | null {
    if (!this.months || this.months.length === 0) return null;
    const idx = Math.min(Math.max(0, this.currentIndex()), this.months.length - 1);
    return this.months.at(idx) as FormGroup;
  }

  nextMonth(): void {
    if (this.currentIndex() < this.months.length - 1) {
      this.triggerSlide('slide-left');
      this.currentIndex.update(i => i + 1);
    }
  }

  prevMonth(): void {
    if (this.currentIndex() > 0) {
      this.triggerSlide('slide-right');
      this.currentIndex.update(i => i - 1);
    }
  }

  goToMonth(index: number): void {
    if (index >= 0 && index < this.months.length) {
      const dir = index > this.currentIndex() ? 'slide-left' : 'slide-right';
      this.triggerSlide(dir);
      this.currentIndex.set(index);
      this.cdr.markForCheck();
    }
  }

  goToCurrentMonth(): void {
    if (!this.months || this.months.length === 0) return;
    const now = new Date();
    const currYear = now.getFullYear();
    const currMonth = now.getMonth();

    const foundIndex = this.months.controls.findIndex(ctrl => {
      const val = ctrl.get('month')?.value;
      if (!val) return false;
      const d = new Date(val);
      return d.getFullYear() === currYear && d.getMonth() === currMonth;
    });

    if (foundIndex !== -1) {
      this.goToMonth(foundIndex);
    }
  }

  isCurrentMonth(index: number): boolean {
    if (!this.months) return false;
    const ctrl = this.months.at(index);
    if (!ctrl) return false;
    const val = ctrl.get('month')?.value;
    if (!val) return false;
    const d = new Date(val);
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }

  private triggerSlide(direction: 'slide-left' | 'slide-right'): void {
    this.slideAnimation.set(direction);
    setTimeout(() => {
      this.slideAnimation.set(null);
      this.cdr.markForCheck();
    }, 250);
  }

  // --- Touch swipe handlers ---
  onTouchStart(event: TouchEvent): void {
    if (!event.touches || event.touches.length === 0) return;
    this.touchStartX = event.touches[0].clientX;
    this.touchStartY = event.touches[0].clientY;
    this.touchEndX = this.touchStartX;
    this.touchEndY = this.touchStartY;
  }

  onTouchMove(event: TouchEvent): void {
    if (!event.touches || event.touches.length === 0) return;
    this.touchEndX = event.touches[0].clientX;
    this.touchEndY = event.touches[0].clientY;
  }

  onTouchEnd(): void {
    const deltaX = this.touchEndX - this.touchStartX;
    const deltaY = this.touchEndY - this.touchStartY;

    // Verify horizontal intent: deltaX exceeds threshold and is significantly larger than deltaY
    if (Math.abs(deltaX) > this.minSwipeDistance && Math.abs(deltaX) > Math.abs(deltaY) * 1.2) {
      // In RTL (Hebrew UI):
      // Swiping to the left (deltaX < 0) advances forward in time (next month)
      // Swiping to the right (deltaX > 0) goes back in time (previous month)
      if (deltaX < 0) {
        this.nextMonth();
      } else {
        this.prevMonth();
      }
    }
  }

  // --- Field focus ---
  focusField(key: string): void {
    this.focusedField[key] = true;
    setTimeout(() => {
      const el = document.querySelector(`input[data-focus-key="${key}"]`) as HTMLInputElement;
      if (el) el.focus();
    }, 0);
  }

  blurField(key: string): void {
    this.focusedField[key] = false;
    this.commitHistory.emit();
    this.cdr.markForCheck();
  }

  // --- Tooltips & sums ---
  getInstallmentTooltip(monthIndex: number, type: 'installments' | 'loans'): string {
    const monthCtrl = this.months.at(monthIndex);
    const dateValue = monthCtrl?.get('month')?.value;
    if (!dateValue) return '';
    const breakdown = this.installmentService.getMonthlyBreakdownForMonth(
      new Date(dateValue),
      this.installmentService.items()
    );
    const relevant = breakdown.filter(b => (type === 'loans' ? b.isLoan : !b.isLoan));
    return relevant
      .map(r => `${r.name}: ${this.decimalPipe.transform(r.amount, '1.0-0')} ₪`)
      .join('\n');
  }

  getAdditionalIncomes(index: number): FormArray {
    return this.months.at(index).get('additionalIncomes') as FormArray;
  }

  getRegularExpenses(index: number): FormArray {
    return this.months.at(index).get('regularExpenses') as FormArray;
  }

  getSpecialExpenses(index: number): FormArray {
    return this.months.at(index).get('specialExpenses') as FormArray;
  }

  getSum(array: FormArray | null | undefined): number {
    if (!array || !array.controls) return 0;
    return array.controls.reduce(
      (sum, ctrl) => sum + (Number(ctrl.get('amount')?.value) || 0),
      0
    );
  }

  getTotalIncome(i: number): number {
    const m = this.months.at(i);
    if (!m) return 0;
    return (Number(m.get('income')?.value) || 0) + this.getSum(this.getAdditionalIncomes(i));
  }

  getTotalExpenses(i: number): number {
    const m = this.months.at(i);
    if (!m) return 0;
    return (
      (Number(m.get('mortgagePayment')?.value) || 0) +
      (Number(m.get('loanPayment')?.value) || 0) +
      (Number(m.get('installmentsPayment')?.value) || 0) +
      this.getSum(this.getRegularExpenses(i)) +
      this.getSum(this.getSpecialExpenses(i))
    );
  }

  getSavings(i: number): number {
    return this.getTotalIncome(i) - this.getTotalExpenses(i);
  }

  getBarWidth(value: number, i: number): number {
    const max = Math.max(this.getTotalIncome(i), this.getTotalExpenses(i), 1);
    return Math.min(100, Math.max(0, (value / max) * 100));
  }

  setRowColor(monthCtrl: any, color: string | null): void {
    if (!monthCtrl) return;
    const current = monthCtrl.get('rowColor')?.value;
    const next = current === color ? null : color;
    monthCtrl.get('rowColor')?.setValue(next);

    if (next === '#dcfce7') {
      monthCtrl.get('expanded')?.setValue(false);
      monthCtrl.get('expandedSpecial')?.setValue(false);
      monthCtrl.get('expandedAdditionalIncomes')?.setValue(false);
    }
    this.colorRow.emit({ monthCtrl, index: this.currentIndex() });
    this.calculate.emit();
    this.cdr.markForCheck();
  }
}
