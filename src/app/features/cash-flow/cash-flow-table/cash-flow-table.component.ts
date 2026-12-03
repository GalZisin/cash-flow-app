import { Component, OnInit, OnDestroy, ChangeDetectorRef, inject, AfterViewInit, ViewChild, ElementRef, Input, OnChanges, SimpleChanges, HostListener, DestroyRef, ChangeDetectionStrategy, signal } from '@angular/core';
import { FormBuilder, FormGroup, FormArray, ReactiveFormsModule, FormControl, AbstractControl } from '@angular/forms';
import { MatTableModule, MatTableDataSource } from '@angular/material/table';
import { MatButtonModule } from '@angular/material/button';
import { MatIconModule } from '@angular/material/icon';
import { MatInputModule } from '@angular/material/input';
import { MatSnackBarModule, MatSnackBar } from '@angular/material/snack-bar';
import { MatMenuModule } from '@angular/material/menu';
import { MatDividerModule } from '@angular/material/divider';
import { MatDialogModule } from '@angular/material/dialog';
import { MatTooltipModule } from '@angular/material/tooltip';
import { CommonModule, DecimalPipe } from '@angular/common';
import { registerLocaleData } from '@angular/common';
import localeHe from '@angular/common/locales/he'; // Import Hebrew locale data
import { combineLatest, firstValueFrom, Observable, Subject } from 'rxjs';
import { toObservable, takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateModule, TranslateService, LangChangeEvent } from '@ngx-translate/core';
import { CashFlowService } from '../../../services/cash-flow.service';
import { CashFlowCalculationService, MonthValues } from '../../../services/cash-flow-calculation.service';
import { InstallmentService } from '../../../services/installment.service';
import { CashFlowExcelExportService } from '../../../services/cash-flow-excel-export.service';
import { buildExportMonthRows, ExportMonthInput, ExportMonthRow, rowColorKey, RowColorKey } from '../../../utils/cash-flow-export.util';
import { CashFlowHistory, CashFlowMonthSnapshot, serializeCashFlowSnapshot } from '../../../utils/cash-flow-history.util';
import { HasUnsavedChanges } from '../../../guards/unsaved-changes.guard';
import { CashFlowPrintReportComponent } from '../cash-flow-print-report/cash-flow-print-report.component';
import { CashFlowPdfDialogComponent, ReportMonthOption } from '../cash-flow-pdf-dialog/cash-flow-pdf-dialog.component';
import { filterRowsByRange, ReportOptions, reportFileName } from '../../../utils/cash-flow-report.util';
import { monthKey } from '../../../utils/cash-flow-chart.util';
import { ExpenseCategorySelectorComponent } from '../expense-category-selector/expense-category-selector.component';
import { CashFlowDefaultsDialogComponent } from '../cash-flow-defaults-dialog/cash-flow-defaults-dialog.component';
import { CashFlowTableSkeletonComponent } from '../cash-flow-table-skeleton/cash-flow-table-skeleton.component';
import { CashFlowCardsComponent } from '../cash-flow-cards/cash-flow-cards.component';
import { ExpenseCategory } from '../../../models/expense-category.model';
import { ExpenseItem, normalizeExpenseItem } from '../../../models/expense.model';
import { Installment } from '../../../models/installment.model';
// GSAP Directives
import { AnimateNumberDirective } from '../../../directives/animate-number.directive';
import { StaggerFadeInDirective } from '../../../directives/stagger-fade-in.directive';
import { AnimateProgressDirective } from '../../../directives/animate-progress.directive';
import gsap from 'gsap';

registerLocaleData(localeHe);

@Component({
  selector: 'app-cash-flow-table',
  imports: [
    CommonModule, ReactiveFormsModule, TranslateModule,
    MatTableModule, MatButtonModule, MatIconModule,
    MatInputModule, MatSnackBarModule, MatMenuModule,
    MatDividerModule, MatDialogModule, MatTooltipModule,
    ExpenseCategorySelectorComponent,
    CashFlowDefaultsDialogComponent,
    CashFlowTableSkeletonComponent,
    CashFlowCardsComponent,
    CashFlowPrintReportComponent,
    CashFlowPdfDialogComponent,
    // GSAP Directives
    AnimateNumberDirective,
    StaggerFadeInDirective,
    AnimateProgressDirective
  ],
  changeDetection: ChangeDetectionStrategy.OnPush,
  providers: [DecimalPipe],
  templateUrl: './cash-flow-table.component.html',
  styleUrl: './cash-flow-table.component.scss'
})
export class CashFlowTableComponent implements OnInit, AfterViewInit, OnChanges, OnDestroy, HasUnsavedChanges {
  @ViewChild('tableContainer') tableContainer!: ElementRef;
  @ViewChild(CashFlowCardsComponent) cardsComponent?: CashFlowCardsComponent;

  // מצב סימולציה - קלט חיצוני
  @Input() isSimulation = false;
  @Input() simulationData: any[] | null = null;
  @Input() readonly = false;

  private fb = inject(FormBuilder);
  private cashFlowService = inject(CashFlowService);
  private snackBar = inject(MatSnackBar);
  private cdr = inject(ChangeDetectorRef);
  private translate = inject(TranslateService);
  private installmentService = inject(InstallmentService);
  private decimalPipe = inject(DecimalPipe);
  private calc = inject(CashFlowCalculationService);
  private excelExport = inject(CashFlowExcelExportService);
  private destroyRef = inject(DestroyRef);
  /** Maps the stored row color (a hex kept for backwards compatibility) to the
   *  data-row-color key the SCSS styles through the theme's status tokens. */
  rowColorKey(hexColor: string | null | undefined): RowColorKey | null {
    return rowColorKey(hexColor);
  }

  cashFlowForm!: FormGroup;
  readonly viewMode = signal<'table' | 'cards'>('table');
  dataSource = new MatTableDataSource<AbstractControl>();
  activeRowCtrl: AbstractControl | null = null;
  activeRowIndex = 0;
  focusedField: Record<string, boolean> = {};
  private _isLoading = false;
  get isLoading(): boolean { return this._isLoading; }
  set isLoading(val: boolean) {
    this._isLoading = val;
    this.cdr.markForCheck();
  }
  animationsEnabled = false;
  lastSavedAt: string | null = null;
  hasUnsavedChanges = false;
  pendingLeavePrompt = false;
  isSavingBeforeLeave = false;
  readonly history = new CashFlowHistory(50);
  private leaveSubject: Subject<boolean> | null = null;
  private isInitialized = false;
  private readonly minLoadingDisplayMs = 650;
  private readonly loaderRevealDelayMs = 250;
  private loaderScheduled = false;
  private loadingStartedAt = 0;
  private isDestroyed = false;
  private loadingHideTimerId: ReturnType<typeof setTimeout> | null = null;
  private loaderRevealTimerId: ReturnType<typeof setTimeout> | null = null;
  private installmentItems$ = toObservable(this.installmentService.items); // Corrected: installmentService.items is already a signal
  private previousInstallments: Installment[] = [];

  displayedColumns = [
    'rowActions',
    'month',
    'startingBalance',
    'income',
    'additionalIncomes',
    'mortgagePayment',
    'loanPayment',
    'installmentsPayment', // New column for installment payments
    'regularExpenses',
    'specialExpenses',
    'visualSummary',
    'endingBalance',
  ];

  readonly ROW_COLORS = [
    { labelKey: 'CASH_FLOW.COLOR_RED', value: '#fee2e2' },
    { labelKey: 'CASH_FLOW.COLOR_YELLOW', value: '#fef9c3' },
    { labelKey: 'CASH_FLOW.COLOR_GREEN', value: '#dcfce7' },
  ];


  getExpenseAmount(monthIndex: number, expenseIndex: number): FormControl<number> {
    const control = this.getRegularExpenses(monthIndex)
      .at(expenseIndex)
      .get('amount');

    if (!control) throw new Error('amount control is missing!');
    return control as FormControl<number>;
  }

  getExpenseDescription(monthIndex: number, expenseIndex: number): FormControl<string> {
    const control = this.getRegularExpenses(monthIndex)
      .at(expenseIndex)
      .get('description');

    if (!control) throw new Error('description control is missing!');
    return control as FormControl<string>;
  }

  getExpenseCategory(monthIndex: number, expenseIndex: number): FormControl<ExpenseCategory> {
    const control = this.getRegularExpenses(monthIndex)
      .at(expenseIndex)
      .get('category');

    if (!control) throw new Error('category control is missing!');
    return control as FormControl<ExpenseCategory>;
  }

  getSpecialExpenseCategory(monthIndex: number, expenseIndex: number): FormControl<ExpenseCategory> {
    const control = this.getSpecialExpenses(monthIndex)
      .at(expenseIndex)
      .get('category');

    if (!control) throw new Error('category control is missing!');
    return control as FormControl<ExpenseCategory>;
  }

  private createExpenseGroup(expense?: Partial<ExpenseItem>): FormGroup {
    const normalized = normalizeExpenseItem(expense ?? {});
    return this.fb.group({
      description: [normalized.description],
      amount: [normalized.amount],
      category: [normalized.category],
    });
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (this.isSimulation && changes['simulationData']) {
      const data = changes['simulationData'].currentValue;
      if (data && Array.isArray(data)) {
        this.loadSimulationData(data);
      }
    }
  }

  ngOnInit(): void {
    this.loadingStartedAt = Date.now();
    this.isLoading = true;
    this.loaderScheduled = false;
    if (typeof window !== 'undefined' && window.innerWidth <= 768) {
      this.viewMode.set('cards');
    }

    this.cashFlowForm = this.fb.group({
      months: this.fb.array([]),
    });

    // אם זה מצב סימולציה עם נתונים חיצוניים - טען אותם ישירות
    if (this.isSimulation) {
      if (this.simulationData && Array.isArray(this.simulationData)) {
        this.loadSimulationData(this.simulationData);
      } else {
        this.isLoading = false;
        this.isInitialized = true;
      }
      return;
    }

    // האזנה לשינויים בפריסות - עדכון התצוגה ושמירה אוטומטית לקובץ ה-JSON
    this.installmentItems$
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
      const currentInstallments = this.installmentService.items();
      if (!this.isInitialized) {
        this.previousInstallments = [...currentInstallments];
        return;
      }
      const removedInstallments = this.previousInstallments.filter(previous =>
        !currentInstallments.some(current => current.id === previous.id)
      );
      removedInstallments.forEach(item => this.removeDeletedLoanAmount(item));
      this.previousInstallments = [...currentInstallments];
      this.calculateEndingBalances();
      this.save(true); // שמירה שקטה כדי לסנכרן את ה-loanPayment החדש לקובץ
    });

    this.scheduleDataLoaderOverlay();

    // הבטחת טעינה מסונכרנת: קודם פריסות/הלוואות ואז תזרים
    combineLatest([
      this.installmentService.load(),
      this.cashFlowService.load()
    ]).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(([_, data]: [unknown, { months: any[] }]) => {
      if (data && data.months?.length) {
        data.months.forEach((m: any) => {
          const rawDate = new Date(m.month);
          const monthDate = new Date(rawDate.getUTCFullYear(), rawDate.getUTCMonth(), 1);
          const monthGroup = this.createMonth(monthDate, m.startingBalance ?? 0);
          const isGreen = m.rowColor === '#dcfce7';

          // נתונים חדשים שומרים את החלק הידני בנפרד, כדי שמחיקת פריסה לא תהפוך
          // את התשלום האוטומטי הישן לתשלום ידני. נתונים ישנים מקבלים fallback.
          const totals = this.installmentService.getMonthlyInstallmentsForMonth(monthDate, this.installmentService.items());
          const savedTotal = Number(m.loanPayment) || 0;
          const manualPart = m.manualLoanPayment !== undefined
            ? Number(m.manualLoanPayment) || 0
            : Math.max(0, savedTotal - totals.loans);

          monthGroup.patchValue({
            income: m.income ?? 0,
            mortgagePayment: m.mortgagePayment ?? 0,
            manualLoanPayment: manualPart
          }, { emitEvent: false });

          monthGroup.get('expanded')?.setValue(!isGreen && m.regularExpenses?.length > 0, { emitEvent: false });
          monthGroup.get('expandedSpecial')?.setValue(!isGreen && m.specialExpenses?.length > 0, { emitEvent: false });
          monthGroup.get('expandedAdditionalIncomes')?.setValue(!isGreen && m.additionalIncomes?.length > 0, { emitEvent: false });

          m.additionalIncomes?.forEach((e: any) =>
            (monthGroup.get('additionalIncomes') as FormArray).push(
              this.fb.group({ description: [e.description ?? ''], amount: [e.amount ?? 0] })
            )
          );

          m.regularExpenses?.forEach((e: Partial<ExpenseItem>) =>
            (monthGroup.get('regularExpenses') as FormArray).push(this.createExpenseGroup(e))
          );

          m.specialExpenses?.forEach((e: Partial<ExpenseItem>) =>
            (monthGroup.get('specialExpenses') as FormArray).push(this.createExpenseGroup(e))
          );

          if (m.rowColor) monthGroup.get('rowColor')?.setValue(m.rowColor, { emitEvent: false });
          this.months.push(monthGroup, { emitEvent: false });
        });
      } else {
        const today = new Date();
        const startMonth = new Date(today.getFullYear(), today.getMonth(), 1);
        this.months.push(this.createMonth(startMonth), { emitEvent: false });
      }
      this.calculateEndingBalances(false);
      this.refreshDataSource();
      this.cashFlowForm.updateValueAndValidity();
      this.isInitialized = true;
      this.history.reset(this.captureSnapshot());
      this.refreshDirtyState();
      this.cardsComponent?.goToCurrentMonth();
      this.cardsComponent?.refresh();

      const elapsed = Date.now() - this.loadingStartedAt;
      const remainingDisplayMs = Math.max(this.minLoadingDisplayMs - elapsed, 0);
      this.loadingHideTimerId = window.setTimeout(() => {
        if (this.isDestroyed) return;
        this.isLoading = false;
        this.loaderScheduled = false;
        this.cdr.detectChanges();
      }, remainingDisplayMs);

      // אנימציית שורות אחרי טעינת הנתונים
      requestAnimationFrame(() => this.animationsEnabled = true);
    });
  }

  ngAfterViewInit(): void {
    requestAnimationFrame(() => this.scheduleDataLoaderOverlay());
  }

  ngOnDestroy(): void {
    this.isDestroyed = true;
    if (this.loadingHideTimerId !== null) {
      clearTimeout(this.loadingHideTimerId);
      this.loadingHideTimerId = null;
    }
    if (this.loaderRevealTimerId !== null) {
      clearTimeout(this.loaderRevealTimerId);
      this.loaderRevealTimerId = null;
    }
    if (this.leaveSubject) {
      this.leaveSubject.next(false);
      this.leaveSubject.complete();
      this.leaveSubject = null;
    }
  }

  get canUndo(): boolean {
    return this.isInitialized && this.history.canUndo;
  }

  get canRedo(): boolean {
    return this.isInitialized && this.history.canRedo;
  }

  canDeactivate(): boolean | Observable<boolean> {
    if (this.isSimulation || !this.hasUnsavedChanges) {
      return true;
    }
    if (this.leaveSubject) {
      return this.leaveSubject.asObservable();
    }
    this.leaveSubject = new Subject<boolean>();
    this.pendingLeavePrompt = true;
    this.cdr.detectChanges();
    return this.leaveSubject.asObservable();
  }

  resolveLeave(allow: boolean): void {
    this.pendingLeavePrompt = false;
    const subject = this.leaveSubject;
    this.leaveSubject = null;
    subject?.next(allow);
    subject?.complete();
    this.cdr.detectChanges();
  }

  saveAndLeave(): void {
    if (this.isSavingBeforeLeave) return;
    this.isSavingBeforeLeave = true;
    this.cdr.markForCheck();
    this.save(
      false,
      () => {
        this.isSavingBeforeLeave = false;
        this.resolveLeave(true);
      },
      () => {
        this.isSavingBeforeLeave = false;
        this.cdr.detectChanges();
      }
    );
  }

  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (!this.isSimulation && this.hasUnsavedChanges) {
      event.preventDefault();
      event.returnValue = '';
    }
  }

  @HostListener('window:keydown', ['$event'])
  onKeyDown(event: KeyboardEvent): void {
    if (!this.isInitialized) return;
    if (this.pendingDeleteExpense || this.showDefaultsDialog || this.showPdfDialog || this.pendingLeavePrompt) return;
    if (!(event.ctrlKey || event.metaKey) || event.altKey) return;

    const key = event.key.toLowerCase();
    const isZ = event.code === 'KeyZ' || key === 'z';
    const isY = event.code === 'KeyY' || key === 'y';
    const isS = event.code === 'KeyS' || key === 's';

    if (isZ && !event.shiftKey) {
      event.preventDefault();
      this.undo();
    } else if (isY || (isZ && event.shiftKey)) {
      event.preventDefault();
      this.redo();
    } else if (isS && !this.isSimulation) {
      event.preventDefault();
      this.save();
    }
  }

  undo(): void {
    if (!this.isInitialized) return;
    const current = this.captureSnapshot();
    const baseline = this.history.current;
    let target: CashFlowMonthSnapshot[] | null = null;

    // If a cell has uncommitted typing in progress, revert that edit first.
    if (baseline && serializeCashFlowSnapshot(current) !== serializeCashFlowSnapshot(baseline)) {
      target = baseline;
    } else {
      target = this.history.undo();
    }
    if (!target) return;

    this.focusedField = {};
    this.applySnapshotsToForm(target);
    this.syncServiceWithCurrentData();
    this.refreshDirtyState();
    this.cardsComponent?.refresh();
    this.cdr.detectChanges();
  }

  redo(): void {
    if (!this.isInitialized) return;
    const target = this.history.redo();
    if (!target) return;

    this.focusedField = {};
    this.applySnapshotsToForm(target);
    this.syncServiceWithCurrentData();
    this.refreshDirtyState();
    this.cardsComponent?.refresh();
    this.cdr.detectChanges();
  }

  commitHistory(): void {
    if (!this.isInitialized) return;
    this.history.push(this.captureSnapshot());
    this.refreshDirtyState();
  }

  refreshDirtyState(): void {
    if (!this.isInitialized || this.isSimulation) {
      this.hasUnsavedChanges = false;
      this.cdr.markForCheck();
      return;
    }
    this.hasUnsavedChanges = this.history.isDirty(this.captureSnapshot());
    this.cdr.markForCheck();
  }

  private captureSnapshot(): CashFlowMonthSnapshot[] {
    return this.months.controls.map(ctrl => ({
      rowColor: ctrl.get('rowColor')?.value ?? null,
      month: this.toMonthString(ctrl.get('month')?.value),
      startingBalance: Number(ctrl.get('startingBalance')?.value) || 0,
      income: Number(ctrl.get('income')?.value) || 0,
      mortgagePayment: Number(ctrl.get('mortgagePayment')?.value) || 0,
      loanPayment: Number(ctrl.get('loanPayment')?.value) || 0,
      manualLoanPayment: Number(ctrl.get('manualLoanPayment')?.value) || 0,
      installmentsPayment: Number(ctrl.get('installmentsPayment')?.value) || 0,
      additionalIncomes: (ctrl.get('additionalIncomes')?.value || []).map((a: any) => ({
        description: String(a.description ?? ''),
        amount: Number(a.amount) || 0
      })),
      regularExpenses: (ctrl.get('regularExpenses')?.value || []).map(normalizeExpenseItem),
      specialExpenses: (ctrl.get('specialExpenses')?.value || []).map(normalizeExpenseItem),
      endingBalance: Number(ctrl.get('endingBalance')?.value) || 0
    }));
  }

  private applySnapshotsToForm(snapshots: CashFlowMonthSnapshot[]): void {
    const expandedByMonth = new Map<string, { reg: boolean; spec: boolean; add: boolean }>();
    this.months.controls.forEach(ctrl => {
      const key = this.toMonthString(ctrl.get('month')?.value).slice(0, 7);
      expandedByMonth.set(key, {
        reg: !!ctrl.get('expanded')?.value,
        spec: !!ctrl.get('expandedSpecial')?.value,
        add: !!ctrl.get('expandedAdditionalIncomes')?.value
      });
    });

    this.months.clear();
    snapshots.forEach(m => {
      const rawDate = new Date(m.month);
      const monthDate = new Date(rawDate.getUTCFullYear(), rawDate.getUTCMonth(), 1);
      const monthGroup = this.createMonth(monthDate, m.startingBalance ?? 0);
      const isGreen = m.rowColor === '#dcfce7';
      const monthKeyStr = m.month.slice(0, 7);
      const prevExpanded = expandedByMonth.get(monthKeyStr);

      monthGroup.patchValue({
        rowColor: m.rowColor ?? null,
        income: m.income ?? 0,
        mortgagePayment: m.mortgagePayment ?? 0,
        loanPayment: m.loanPayment ?? 0,
        manualLoanPayment: m.manualLoanPayment ?? 0,
        installmentsPayment: m.installmentsPayment ?? 0,
        endingBalance: m.endingBalance ?? 0
      }, { emitEvent: false });

      m.additionalIncomes?.forEach(e =>
        (monthGroup.get('additionalIncomes') as FormArray).push(
          this.fb.group({ description: [e.description ?? ''], amount: [e.amount ?? 0] })
        )
      );
      m.regularExpenses?.forEach(e =>
        (monthGroup.get('regularExpenses') as FormArray).push(this.createExpenseGroup(e))
      );
      m.specialExpenses?.forEach(e =>
        (monthGroup.get('specialExpenses') as FormArray).push(this.createExpenseGroup(e))
      );

      monthGroup.get('expanded')?.setValue(
        prevExpanded ? prevExpanded.reg : (!isGreen && (m.regularExpenses?.length || 0) > 0),
        { emitEvent: false }
      );
      monthGroup.get('expandedSpecial')?.setValue(
        prevExpanded ? prevExpanded.spec : (!isGreen && (m.specialExpenses?.length || 0) > 0),
        { emitEvent: false }
      );
      monthGroup.get('expandedAdditionalIncomes')?.setValue(
        prevExpanded ? prevExpanded.add : (!isGreen && (m.additionalIncomes?.length || 0) > 0),
        { emitEvent: false }
      );

      this.months.push(monthGroup, { emitEvent: false });
    });

    this.refreshDataSource();
    this.cashFlowForm.updateValueAndValidity();
    this.cardsComponent?.refresh();
  }

  onExpenseCategoryChange(monthIndex: number, expenseIndex: number, type: 'regular' | 'special', category: ExpenseCategory): void {
    const control = type === 'regular'
      ? this.getExpenseCategory(monthIndex, expenseIndex)
      : this.getSpecialExpenseCategory(monthIndex, expenseIndex);
    control.setValue(category);
    this.commitHistory();
  }

  private scheduleDataLoaderOverlay(): void {
    if (this.isSimulation || this.loaderScheduled || this.isInitialized) {
      return;
    }

    this.loaderScheduled = true;
    this.loaderRevealTimerId = window.setTimeout(() => {
      if (!this.isDestroyed && !this.isInitialized && !this.isSimulation) {
        this.isLoading = true;
        this.cdr.detectChanges();
      }
    }, this.loaderRevealDelayMs);
  }

  /**
   * אנימציה יפה של שורות הטבלה - מופיעות אחת אחרי השניה
   */
  private animateTableRows(): void {
    // המתנה קצרה לוודא שה-DOM מוכן
    setTimeout(() => {
      const container = this.tableContainer?.nativeElement as HTMLElement;
      const rows = (container || document).querySelectorAll('.mat-mdc-row');

      if (rows.length > 0) {
        // הגדרת מצב התחלתי
        gsap.set(rows, {
          opacity: 0,
          y: 30,
          scale: 0.95
        });

        // אנימציה מדורגת
        gsap.to(rows, {
          opacity: 1,
          y: 0,
          scale: 1,
          duration: 0.6,
          ease: 'back.out(1.2)',
          stagger: {
            amount: 0.8, // סה"כ זמן לכל השורות
            from: 'start' // מלמעלה למטה
          }
        });
      }
    }, 100);
  }

  get months(): FormArray {
    return this.cashFlowForm.get('months') as FormArray;
  }

  createMonth(month: Date, startingBalance: number = 0): FormGroup {
    return this.fb.group({
      rowColor: [null],
      month: [month],
      startingBalance: [startingBalance],
      income: [0],
      mortgagePayment: [0],
      loanPayment: [0],
      manualLoanPayment: [0], // שדה פנימי לשמירת הערך הידני מהטבלה
      installmentsPayment: [0], // Initialize new field
      additionalIncomes: this.fb.array([]),
      regularExpenses: this.fb.array([]),
      specialExpenses: this.fb.array([]),
      endingBalance: [startingBalance],
      expanded: [false],
      expandedSpecial: [false],
      expandedAdditionalIncomes: [false]
    });
  }

  getRegularExpenses(monthIndex: number): FormArray {
    return this.months.at(monthIndex).get('regularExpenses') as FormArray;
  }

  getAdditionalIncomes(monthIndex: number): FormArray {
    return this.months.at(monthIndex).get('additionalIncomes') as FormArray;
  }

  // --- Per-month totals (arithmetic lives in CashFlowCalculationService) ---
  private monthValues(index: number): MonthValues { return this.months.at(index).value as MonthValues; }

  getAdditionalIncomesSum(index: number): number { return this.calc.sumAmounts(this.getAdditionalIncomes(index).value); }
  getRegularExpensesSum(index: number): number { return this.calc.sumAmounts(this.getRegularExpenses(index).value); }
  getSpecialExpenses(monthIndex: number): FormArray { return this.months.at(monthIndex).get('specialExpenses') as FormArray; }
  getSpecialExpensesSum(index: number): number { return this.calc.sumAmounts(this.getSpecialExpenses(index).value); }
  getTotalIncome(index: number): number { return this.calc.totalIncome(this.monthValues(index)); }
  getTotalExpenses(index: number): number { return this.calc.totalExpenses(this.monthValues(index)); }
  getSavings(index: number): number { return this.getTotalIncome(index) - this.getTotalExpenses(index); }
  getBarWidth(value: number, index: number): number {
    return this.calc.calculateBarWidth(value, Math.max(this.getTotalIncome(index), this.getTotalExpenses(index), 1));
  }

  addRegularExpense(monthIndex: number) {
    this.getRegularExpenses(monthIndex).push(this.createExpenseGroup());
    this.calculateEndingBalances();
    this.commitHistory();
  }

  addAdditionalIncome(monthIndex: number) {
    this.getAdditionalIncomes(monthIndex).push(this.fb.group({ description: [''], amount: [0] }));
    this.calculateEndingBalances();
    this.commitHistory();
  }

  removeRegularExpense(monthIndex: number, expenseIndex: number) {
    this.confirmDeleteExpense(monthIndex, expenseIndex, 'regular');
  }

  pendingDeleteExpense: { monthIndex: number; expenseIndex: number; type: 'regular' | 'special' | 'additionalIncome' } | null = null;

  // --- Defaults dialog (CashFlowDefaultsDialogComponent loads, edits and saves the defaults itself) ---
  showDefaultsDialog = false;
  openDefaultsDialog() { this.showDefaultsDialog = true; this.cdr.markForCheck(); }
  closeDefaultsDialog() { this.showDefaultsDialog = false; this.cdr.markForCheck(); }

  toggleViewMode(): void {
    this.viewMode.update(mode => (mode === 'table' ? 'cards' : 'table'));
    this.cdr.markForCheck();
  }

  onAddExpenseFromCard(event: { monthIndex: number; type: string }): void {
    if (event.type === 'regular') {
      this.addRegularExpense(event.monthIndex);
    } else if (event.type === 'special') {
      this.addSpecialExpense(event.monthIndex);
    } else if (event.type === 'additionalIncome') {
      this.addAdditionalIncome(event.monthIndex);
    }
  }

  onDeleteExpenseFromCard(event: { monthIndex: number; expenseIndex: number; type: string }): void {
    this.confirmDeleteExpense(
      event.monthIndex,
      event.expenseIndex,
      event.type as 'regular' | 'special' | 'additionalIncome'
    );
  }

  onColorRowFromCard(): void {
    this.refreshDataSource();
    this.commitHistory();
  }

  // --- Duplicate month ---
  duplicateMonth(monthIndex: number) {
    const src = this.months.at(monthIndex);
    const lastCtrl = this.months.at(this.months.length - 1);
    this.calculateEndingBalances();
    const lastMonthDate: Date = lastCtrl.get('month')?.value;
    const nextMonth = new Date(lastMonthDate.getFullYear(), lastMonthDate.getMonth() + 1, 1);
    const lastEndingBalance = lastCtrl.get('endingBalance')?.value || 0;
    const isGreen = src.get('rowColor')?.value === '#dcfce7';

    const newMonth = this.createMonth(nextMonth, lastEndingBalance);
    newMonth.get('income')?.setValue(src.get('income')?.value, { emitEvent: false });
    newMonth.get('mortgagePayment')?.setValue(src.get('mortgagePayment')?.value, { emitEvent: false });
    // שכפול החלק הידני של ההלוואה
    newMonth.get('manualLoanPayment')?.setValue(src.get('manualLoanPayment')?.value, { emitEvent: false });

    const srcAddIncome: { description: string; amount: number }[] = src.get('additionalIncomes')?.value || [];
    srcAddIncome.forEach(e =>
      (newMonth.get('additionalIncomes') as FormArray).push(
        this.fb.group({ description: [e.description], amount: [e.amount] })
      )
    );
    if (!isGreen && srcAddIncome.length > 0) newMonth.get('expandedAdditionalIncomes')?.setValue(true, { emitEvent: false });

    const srcRegular: ExpenseItem[] = (src.get('regularExpenses')?.value || []).map(normalizeExpenseItem);
    srcRegular.forEach(e =>
      (newMonth.get('regularExpenses') as FormArray).push(this.createExpenseGroup(e))
    );
    if (!isGreen && srcRegular.length > 0) newMonth.get('expanded')?.setValue(true, { emitEvent: false });

    const srcSpecial: ExpenseItem[] = (src.get('specialExpenses')?.value || []).map(normalizeExpenseItem);
    srcSpecial.forEach(e =>
      (newMonth.get('specialExpenses') as FormArray).push(this.createExpenseGroup(e))
    );
    if (!isGreen && srcSpecial.length > 0) newMonth.get('expandedSpecial')?.setValue(true, { emitEvent: false });

    this.months.push(newMonth);
    this.calculateEndingBalances();
    this.refreshDataSource();
    this.commitHistory();
  }

  confirmDeleteExpense(monthIndex: number, expenseIndex: number, type: 'regular' | 'special' | 'additionalIncome') {
    this.pendingDeleteExpense = { monthIndex, expenseIndex, type };
    this.cdr.markForCheck();
  }

  doDeleteExpense() {
    if (!this.pendingDeleteExpense) return;
    const { monthIndex, expenseIndex, type } = this.pendingDeleteExpense;
    if (type === 'regular') {
      this.getRegularExpenses(monthIndex).removeAt(expenseIndex);
    } else if (type === 'additionalIncome') {
      this.getAdditionalIncomes(monthIndex).removeAt(expenseIndex);
    } else {
      this.getSpecialExpenses(monthIndex).removeAt(expenseIndex);
    }
    this.calculateEndingBalances();
    this.pendingDeleteExpense = null;
    this.commitHistory();
  }

  cancelDeleteExpense() {
    this.cdr.markForCheck();
    this.pendingDeleteExpense = null;
  }

  addSpecialExpense(monthIndex: number) {
    this.getSpecialExpenses(monthIndex).push(this.createExpenseGroup());
    this.calculateEndingBalances();
    this.commitHistory();
  }

  removeSpecialExpense(monthIndex: number, expenseIndex: number) {
    this.confirmDeleteExpense(monthIndex, expenseIndex, 'special');
  }

  getAdditionalIncomeAmount(monthIndex: number, expenseIndex: number): FormControl<number> {
    const control = this.getAdditionalIncomes(monthIndex).at(expenseIndex).get('amount');
    if (!control) throw new Error('amount control is missing!');
    return control as FormControl<number>;
  }

  getAdditionalIncomeDescription(monthIndex: number, expenseIndex: number): FormControl<string> {
    const control = this.getAdditionalIncomes(monthIndex).at(expenseIndex).get('description');
    if (!control) throw new Error('description control is missing!');
    return control as FormControl<string>;
  }

  getSpecialExpenseAmount(monthIndex: number, expenseIndex: number): FormControl<number> {
    const control = this.getSpecialExpenses(monthIndex).at(expenseIndex).get('amount');
    if (!control) throw new Error('amount control is missing!');
    return control as FormControl<number>;
  }

  getSpecialExpenseDescription(monthIndex: number, expenseIndex: number): FormControl<string> {
    const control = this.getSpecialExpenses(monthIndex).at(expenseIndex).get('description');
    if (!control) throw new Error('description control is missing!');
    return control as FormControl<string>;
  }

  /** 
   * מתודה לעדכון החלק הידני כאשר המשתמש מקליד ישירות בעמודת ההלוואות בטבלה.
   * יש לקרוא לה ב-HTML מהאירוע (blur) או (change) של שדה ה-loanPayment.
   */
  onLoanPaymentChange(index: number) {
    const monthCtrl = this.months.at(index);
    const monthDateValue = monthCtrl.get('month')?.value;
    if (!monthDateValue) return;

    const totals = this.installmentService.getMonthlyInstallmentsForMonth(new Date(monthDateValue), this.installmentService.items());
    const totalEntered = Number(monthCtrl.get('loanPayment')?.value) || 0;

    // החלק הידני הוא הסכום שהוכנס פחות מה שמגיע אוטומטית מהפריסות
    const manualPart = Math.max(0, totalEntered - totals.loans);
    monthCtrl.get('manualLoanPayment')?.setValue(manualPart, { emitEvent: false });
    this.calculateEndingBalances();
    this.commitHistory();
  }

  /**
   * Recalculates ending balances for all months in sequence.
   * @param updateStartingBalances When true (default), also propagates each month's
   *   ending balance as the next month's starting balance. Pass false on initial load
   *   to preserve the starting balances that were saved to the server.
   */
  calculateEndingBalances(updateStartingBalances = true) {
    let prevEndingBalance = 0;
    this.months.controls.forEach((monthCtrl, i) => {
      // עדכון תשלומי הפריסות עבור החודש הספציפי מהשירות
      const monthDateValue = monthCtrl.get('month')?.value;
      if (monthDateValue) {
        const targetDate = new Date(monthDateValue);
        const totals = this.installmentService.getMonthlyInstallmentsForMonth(
          targetDate,
          this.installmentService.items()
        );

        const manualValue = Number(monthCtrl.get('manualLoanPayment')?.value) || 0;

        monthCtrl.get('installmentsPayment')?.setValue(totals.installments, { emitEvent: false });
        // עדכון התצוגה בטבלה כסכום של ידני + אוטומטי
        monthCtrl.get('loanPayment')?.setValue(manualValue + totals.loans, { emitEvent: false });
      }

      const startingBalance = Number(monthCtrl.get('startingBalance')?.value) || 0;
      const totalStarting = i === 0 ? startingBalance : prevEndingBalance;
      const endingBalance = this.calc.endingBalance(totalStarting, monthCtrl.value as MonthValues);

      if (updateStartingBalances && i > 0) {
        monthCtrl.get('startingBalance')?.setValue(prevEndingBalance, { emitEvent: false });
      }
      monthCtrl.get('endingBalance')?.setValue(endingBalance, { emitEvent: false });
      prevEndingBalance = endingBalance;
    });

    // עדכון ה-Service בנתונים העדכניים ביותר עבור הסימולטור של הפריסות
    this.syncServiceWithCurrentData();
    this.refreshDirtyState();
    this.cardsComponent?.refresh();
    this.cdr.detectChanges();
  }

  private syncServiceWithCurrentData() {
    this.cashFlowService.updateMonths(this.captureSnapshot());
  }

  refreshDataSource() {
    this.cdr.markForCheck();
    this.dataSource.data = [...this.months.controls];
    this.cardsComponent?.refresh();
  }

  addMonth() {
    const lastCtrl = this.months.at(this.months.length - 1);
    this.calculateEndingBalances();
    const lastMonthDate: Date = lastCtrl.get('month')?.value;
    const nextMonth = new Date(lastMonthDate.getFullYear(), lastMonthDate.getMonth() + 1, 1);
    const lastEndingBalance = lastCtrl.get('endingBalance')?.value || 0;

    this.cashFlowService.loadDefaults().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(defaults => {
      const newMonth = this.createMonth(nextMonth, lastEndingBalance);
      newMonth.get('income')?.setValue(defaults.income, { emitEvent: false });
      newMonth.get('mortgagePayment')?.setValue(defaults.mortgagePayment, { emitEvent: false });

      const totals = this.installmentService.getMonthlyInstallmentsForMonth(nextMonth, this.installmentService.items());
      // הגדרת ברירת המחדל בשדה הידני
      newMonth.get('manualLoanPayment')?.setValue(defaults.loanPayment, { emitEvent: false });
      newMonth.get('loanPayment')?.setValue(totals.loans + defaults.loanPayment, { emitEvent: false });
      newMonth.get('installmentsPayment')?.setValue(totals.installments, { emitEvent: false });

      (defaults as any).additionalIncomes?.forEach((e: any) =>
        (newMonth.get('additionalIncomes') as FormArray).push(
          this.fb.group({ description: [e.description], amount: [e.amount] })
        )
      );
      if ((defaults as any).additionalIncomes?.length > 0) newMonth.get('expandedAdditionalIncomes')?.setValue(true, { emitEvent: false });

      defaults.regularExpenses.forEach(e =>
        (newMonth.get('regularExpenses') as FormArray).push(this.createExpenseGroup(e))
      );
      if (defaults.regularExpenses.length > 0) newMonth.get('expanded')?.setValue(true, { emitEvent: false });

      defaults.specialExpenses.forEach(e =>
        (newMonth.get('specialExpenses') as FormArray).push(this.createExpenseGroup(e))
      );
      if (defaults.specialExpenses.length > 0) newMonth.get('expandedSpecial')?.setValue(true, { emitEvent: false });

      this.months.push(newMonth);
      this.calculateEndingBalances();
      this.refreshDataSource();
      this.commitHistory();

      // אנימציה לשורה החדשה
      this.animateNewRow();
    });
  }

  /**
   * אנימציה לשורה חדשה שנוספה
   */
  private animateNewRow(): void {
    setTimeout(() => {
      const container = this.tableContainer?.nativeElement as HTMLElement;
      const rows = (container || document).querySelectorAll('.mat-mdc-row');
      const lastRow = rows[rows.length - 1];

      if (lastRow) {
        gsap.from(lastRow, {
          opacity: 0,
          x: -50,
          scale: 0.9,
          duration: 0.6,
          ease: 'back.out(1.4)',
          clearProps: 'all' // ניקוי properties אחרי האנימציה
        });
      }
    }, 50);
  }

  toMonthString(date: Date): string { return this.calc.toMonthString(date); }

  save(silent: boolean = false, onSuccess?: () => void, onError?: () => void) {
    // הגנה מפני שמירה של מערך ריק במקרה של תקלה בטעינה או מרוץ תהליכים
    if (!this.isInitialized || !this.months || this.months.length === 0) {
      onError?.();
      return;
    }

    const snapshot = this.captureSnapshot();
    const data = { months: snapshot };
    this.cashFlowService.save(data).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.history.markSaved(snapshot);
        this.refreshDirtyState();
        this.lastSavedAt = new Date().toLocaleString('he-IL', {
          day: '2-digit',
          month: '2-digit',
          year: 'numeric',
          hour: '2-digit',
          minute: '2-digit'
        });
        this.cdr.detectChanges();
        if (!silent) {
          this.translate.get('CASH_FLOW.SAVED_SUCCESS').pipe(takeUntilDestroyed(this.destroyRef)).subscribe(msg =>
            this.snackBar.open(msg, '', { duration: 3000, panelClass: 'snack-success' })
          );
        }
        onSuccess?.();
      },
      error: () => {
        onError?.();
      }
    });
  }

  setRowColor(monthCtrl: any, color: string | null) {
    const current = monthCtrl.get('rowColor')?.value;
    const next = current === color ? null : color;
    monthCtrl.get('rowColor')?.setValue(next);

    // אם נבחר צבע ירוק, נצמצם את הכל אוטומטית
    if (next === '#dcfce7') {
      monthCtrl.get('expanded')?.setValue(false);
      monthCtrl.get('expandedSpecial')?.setValue(false);
      monthCtrl.get('expandedAdditionalIncomes')?.setValue(false);
    }

    this.refreshDataSource();
    this.commitHistory();
    this.cdr.detectChanges();
  }

  getInstallmentTooltip(monthIndex: number, type: 'installments' | 'loans'): string {
    const monthCtrl = this.months.at(monthIndex);
    const dateValue = monthCtrl.get('month')?.value;
    if (!dateValue) return '';

    const breakdown = this.installmentService.getMonthlyBreakdownForMonth(
      new Date(dateValue),
      this.installmentService.items()
    );

    const relevant = breakdown.filter(b => type === 'loans' ? b.isLoan : !b.isLoan);
    if (relevant.length === 0) return '';

    return relevant
      .map(r => `${r.name}: ${this.decimalPipe.transform(r.amount, '1.0-0')} ₪`)
      .join('\n');
  }

  private removeDeletedLoanAmount(item: Installment): void {
    this.months.controls.forEach(monthCtrl => {
      const monthDate = monthCtrl.get('month')?.value;
      const manualPayment = Number(monthCtrl.get('manualLoanPayment')?.value) || 0;
      if (!monthDate || manualPayment <= 0) return;

      const deletedLoanPayment = this.installmentService.getMonthlyInstallmentsForMonth(
        new Date(monthDate),
        [item]
      ).loans;

      // Remove only an exact stale copy; a different amount may be a real manual payment.
      if (deletedLoanPayment > 0 && Math.abs(manualPayment - deletedLoanPayment) < 0.01) {
        monthCtrl.get('manualLoanPayment')?.setValue(0, { emitEvent: false });
        monthCtrl.get('loanPayment')?.setValue(
          Math.max(0, (Number(monthCtrl.get('loanPayment')?.value) || 0) - deletedLoanPayment),
          { emitEvent: false }
        );
      }
    });
  }

  focusField(key: string) {
    this.focusedField[key] = true;
    this.cdr.markForCheck();
    // המתנה לרינדור של ה-input (בגלל ה-ngIf) ואז ביצוע פוקוס
    setTimeout(() => {
      const el = document.querySelector(`input[data-focus-key="${key}"]`) as HTMLInputElement;
      if (el) el.focus();
    }, 0);
  }

  blurField(key: string) {
    this.focusedField[key] = false;
    this.commitHistory();
    this.cdr.markForCheck();
  }

  /**
   * גולל את הטבלה לשורת החודש הנוכחי.
   * אם החודש הנוכחי לא קיים ברשימה - לא עושה כלום.
   */
  scrollToCurrentMonth(): void {
    if (this.viewMode() === 'cards') {
      this.cardsComponent?.goToCurrentMonth();
      return;
    }
    const now = new Date();
    const currentMonthIndex = this.months.controls.findIndex(ctrl => {
      const d: Date = ctrl.get('month')?.value;
      return d instanceof Date &&
        d.getFullYear() === now.getFullYear() &&
        d.getMonth() === now.getMonth();
    });

    if (currentMonthIndex === -1) return;

    const container = this.tableContainer?.nativeElement as HTMLElement;
    if (!container) return;

    const targetCell = container.querySelector(
      `td[data-month-index="${currentMonthIndex}"]`
    ) as HTMLElement | null;

    if (targetCell) {
      targetCell.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }

  /**
   * טעינת נתוני סימולציה מקלט חיצוני
   */
  private loadSimulationData(data: any[]): void {
    if (!this.cashFlowForm) {
      this.cashFlowForm = this.fb.group({
        months: this.fb.array([]),
      });
    }
    this.months.clear();

    if (!data || data.length === 0) {
      this.refreshDataSource();
      this.isInitialized = true;
      this.isLoading = false;
      this.cdr.detectChanges();
      return;
    }

    data.forEach((m: any) => {
      const rawDate = new Date(m.month);
      const monthDate = new Date(rawDate.getUTCFullYear(), rawDate.getUTCMonth(), 1);
      const monthGroup = this.createMonth(monthDate, m.startingBalance ?? 0);

      monthGroup.patchValue({
        income: m.income ?? 0,
        mortgagePayment: m.mortgagePayment ?? 0,
        loanPayment: m.loanPayment ?? 0,
        manualLoanPayment: m.manualLoanPayment ?? 0,
        installmentsPayment: m.installmentsPayment ?? 0,
        endingBalance: m.endingBalance ?? 0,
        rowColor: m.rowColor ?? null
      }, { emitEvent: false });

      // הוספת הכנסות נוספות
      m.additionalIncomes?.forEach((e: any) =>
        (monthGroup.get('additionalIncomes') as FormArray).push(
          this.fb.group({
            description: [e.description ?? ''],
            amount: [e.amount ?? 0]
          })
        )
      );

      // הוספת הוצאות רגילות
      m.regularExpenses?.forEach((e: Partial<ExpenseItem>) =>
        (monthGroup.get('regularExpenses') as FormArray).push(this.createExpenseGroup(e))
      );

      // הוצאות מיוחדות (כולל אלו שנוספו מיעדים)
      m.specialExpenses?.forEach((e: Partial<ExpenseItem>) => {
        const expenseGroup = this.createExpenseGroup(e);
        if (e.goalRelated) {
          expenseGroup.addControl('goalRelated', this.fb.control(true));
          expenseGroup.addControl('goalId', this.fb.control(e.goalId));
        }
        (monthGroup.get('specialExpenses') as FormArray).push(expenseGroup);
      });

      // מצב התרחבות - צמצום אוטומטי של שורות מסומנות בירוק
      const isGreen = m.rowColor === '#dcfce7';
      monthGroup.get('expanded')?.setValue(!isGreen && (m.regularExpenses?.length || 0) > 0, { emitEvent: false });
      monthGroup.get('expandedSpecial')?.setValue(!isGreen && (m.specialExpenses?.length || 0) > 0, { emitEvent: false });
      monthGroup.get('expandedAdditionalIncomes')?.setValue(!isGreen && (m.additionalIncomes?.length || 0) > 0, { emitEvent: false });

      this.months.push(monthGroup);
    });

    // רענון חד-פעמי בסוף הטעינה
    this.dataSource.data = [...this.months.controls];
    this.isInitialized = true;
    this.isLoading = false;
    this.history.reset(this.captureSnapshot());
    this.refreshDirtyState();
    this.cardsComponent?.goToCurrentMonth();
    this.cardsComponent?.refresh();
    this.cdr.detectChanges();
  }

  // --- PDF (print) report: CashFlowPrintReportComponent replaces the table in print ---
  printRows: ExportMonthRow[] = [];
  printedAt = new Date();
  printIncludeCharts = true;
  printIncludeDetails = true;
  showPdfDialog = false;
  pdfMonthOptions: ReportMonthOption[] = [];
  /** The last range picked in the dialog (pre-fills the next opening). */
  lastPdfOptions: ReportOptions | null = null;
  /** The range for the print that is about to start; Ctrl+P without the dialog prints everything. */
  private pendingPdfOptions: ReportOptions | null = null;
  private isPrintPrepared = false;
  private restoreThemeAfterPrint: (() => void) | null = null;
  private titleBeforePrint: string | null = null;

  /** "Export PDF" opens the range dialog; the dialog's confirm starts the print. */
  print() {
    const label = new Intl.DateTimeFormat('he-IL', { month: 'long', year: 'numeric' });
    this.pdfMonthOptions = buildExportMonthRows(this.months.getRawValue())
      .map(r => ({ key: monthKey(r.month), label: label.format(r.month) }))
      .sort((a, b) => a.key.localeCompare(b.key));
    this.showPdfDialog = true;
    this.cdr.markForCheck();
  }

  closePdfDialog() { this.showPdfDialog = false; this.cdr.markForCheck(); }

  onPdfConfirmed(options: ReportOptions) {
    this.lastPdfOptions = options;
    this.pendingPdfOptions = options;
    this.showPdfDialog = false;
    // Render the print report BEFORE window.print() so Chromium's print preview
    // snapshots the populated rows, charts and light-mode tokens instead of an empty report.
    this.preparePrintReport(options);
    // Let the dialog leave the DOM and the report paint before window.print() freezes the page.
    setTimeout(() => window.print(), 80);
  }

  private preparePrintReport(options: ReportOptions | null) {
    const all = this.cashFlowForm ? buildExportMonthRows(this.months.getRawValue()) : [];
    this.printRows = filterRowsByRange(all, options);
    this.printIncludeCharts = options?.includeCharts ?? true;
    this.printIncludeDetails = options?.includeDetails ?? true;
    this.printedAt = new Date();
    this.useLightModeWhilePrinting();
    // "שמור כ-PDF" מציע את כותרת הדף כשם הקובץ
    this.titleBeforePrint ??= document.title;
    document.title = reportFileName(this.printRows);
    this.isPrintPrepared = true;
    this.cdr.detectChanges();
  }

  /** Runs for the PDF button and for Ctrl+P alike: rebuilds the report from the table as shown. */
  @HostListener('window:beforeprint')
  onBeforePrint() {
    if (!this.isPrintPrepared) {
      this.preparePrintReport(this.pendingPdfOptions);
    }
  }

  @HostListener('window:afterprint')
  onAfterPrint() {
    if (this.titleBeforePrint !== null) document.title = this.titleBeforePrint;
    this.titleBeforePrint = null;
    this.pendingPdfOptions = null;
    this.isPrintPrepared = false;
    this.restoreThemeAfterPrint?.();
    this.restoreThemeAfterPrint = null;
  }

  /** A dark-mode PDF is unreadable on paper, so the report always prints with the light tokens. */
  private useLightModeWhilePrinting() {
    const root = document.documentElement;
    if (this.restoreThemeAfterPrint || !root.classList.contains('dark-mode')) return;
    const bsTheme = root.getAttribute('data-bs-theme');
    root.classList.remove('dark-mode');
    root.setAttribute('data-bs-theme', 'light');
    this.restoreThemeAfterPrint = () => {
      root.classList.add('dark-mode');
      if (bsTheme) root.setAttribute('data-bs-theme', bsTheme);
    };
  }

  isExportingExcel = false;

  /**
   * ייצוא לקובץ xlsx מהנתונים השמורים ב-MSSQL (קריאה טרייה מהשרת, בלי שינויים שלא נשמרו).
   * במצב סימולציה הנתונים לא נמצאים בשרת, ולכן מייצאים את מה שבטבלה.
   */
  async exportExcel() {
    if (this.isExportingExcel) return;
    this.isExportingExcel = true;
    this.cdr.detectChanges();
    try {
      const months: ExportMonthInput[] = this.isSimulation
        ? this.months.getRawValue()
        : (await firstValueFrom(this.cashFlowService.fetchSaved())).months ?? [];
      await this.excelExport.exportToFile(months);
    } catch {
      this.snackBar.open(this.translate.instant('CASH_FLOW.EXPORT_EXCEL_FAILED'), '', { duration: 4000 });
    } finally {
      this.isExportingExcel = false;
      this.cdr.detectChanges();
    }
  }

}
