import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';
import { CashFlowService } from '../../../services/cash-flow.service';
import { CashFlowExcelExportService } from '../../../services/cash-flow-excel-export.service';
import { InstallmentService } from '../../../services/installment.service';

import { CashFlowTableComponent } from './cash-flow-table.component';

describe('CashFlowTableComponent', () => {
  let component: CashFlowTableComponent;
  let fixture: ComponentFixture<CashFlowTableComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [CashFlowTableComponent, TranslateModule.forRoot()]
    })
      .compileComponents();

    fixture = TestBed.createComponent(CashFlowTableComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('maps the stored row color hex to a display key', () => {
    expect(component.rowColorKey('#dcfce7')).toBe('green');
    expect(component.rowColorKey('#fef9c3')).toBe('yellow');
    expect(component.rowColorKey('#fee2e2')).toBe('red');
    expect(component.rowColorKey('#123456')).toBeNull();
    expect(component.rowColorKey(null)).toBeNull();
  });

  it('should show the loading state while data is not ready', () => {
    component.isLoading = true;
    fixture.detectChanges();

    const loader = fixture.nativeElement.querySelector('[data-testid="cash-flow-table-loader"]');
    expect(loader).not.toBeNull();
  });

  it('should hide the loading state once data is ready', () => {
    component.isLoading = false;
    fixture.detectChanges();

    const loader = fixture.nativeElement.querySelector('[data-testid="cash-flow-table-loader"]');
    expect(loader).toBeNull();
  });

  it('rebuilds the print report from the table and prints in light mode', () => {
    const root = document.documentElement;
    root.classList.add('dark-mode');
    root.setAttribute('data-bs-theme', 'dark');
    try {
      window.dispatchEvent(new Event('beforeprint'));
      expect(component.printRows.length).toBe(component.months.length);
      expect(root.classList.contains('dark-mode')).toBeFalse();

      window.dispatchEvent(new Event('afterprint'));
      expect(root.classList.contains('dark-mode')).toBeTrue();
      expect(root.getAttribute('data-bs-theme')).toBe('dark');
    } finally {
      root.classList.remove('dark-mode');
      root.setAttribute('data-bs-theme', 'light');
    }
  });

  it('prints only the range picked in the PDF dialog, then falls back to everything', () => {
    jasmine.clock().install();
    try {
      const printSpy = spyOn(window, 'print');
      component.months.clear();
      [0, 1, 2].forEach(m => component.months.push(component.createMonth(new Date(2026, m, 1))));

      component.print();
      expect(component.showPdfDialog).toBeTrue();
      expect(component.pdfMonthOptions.map(o => o.key)).toEqual(['2026-01', '2026-02', '2026-03']);

      component.onPdfConfirmed({ from: '2026-02', to: '2026-03', includeCharts: false, includeDetails: true });
      expect(component.showPdfDialog).toBeFalse();
      expect(component.printRows.length).toBe(2);
      expect(component.printIncludeCharts).toBeFalse();
      jasmine.clock().tick(90);
      expect(printSpy).toHaveBeenCalledTimes(1);

      window.dispatchEvent(new Event('beforeprint'));
      expect(component.printRows.length).toBe(2);
      expect(component.printIncludeCharts).toBeFalse();
      window.dispatchEvent(new Event('afterprint'));

      window.dispatchEvent(new Event('beforeprint'));
      expect(component.printRows.length).toBe(3);
      window.dispatchEvent(new Event('afterprint'));
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('exports Excel from the saved server data, not from unsaved table edits', async () => {
    const saved = [{ month: '2026-10-01T00:00:00.000Z', startingBalance: 0, income: 9000, mortgagePayment: 0, loanPayment: 0, regularExpenses: [], specialExpenses: [], endingBalance: 9000 }];
    const fetchSaved = spyOn(TestBed.inject(CashFlowService), 'fetchSaved').and.returnValue(of({ months: saved }));
    const exportToFile = spyOn(TestBed.inject(CashFlowExcelExportService), 'exportToFile').and.resolveTo();

    await component.exportExcel();

    expect(fetchSaved).toHaveBeenCalledTimes(1);
    expect(exportToFile).toHaveBeenCalledOnceWith(saved);
    expect(component.isExportingExcel).toBeFalse();
  });

  it('unsubscribes from installment updates when destroyed', () => {
    const installmentService = TestBed.inject(InstallmentService);
    const saveSpy = spyOn(component, 'save');

    fixture.destroy();

    (installmentService as any)._items.set([
      { id: 'inst-1', name: 'Loan 1', totalAmount: 1000, paymentType: 'manual', monthlyPayment: 100, installmentsCount: 10, startDate: '2026-01-01' }
    ]);

    expect(saveSpy).not.toHaveBeenCalled();
  });

  it('tracks dirty state, supports undo/redo and clears dirty after save', () => {
    component.months.clear();
    component.months.push(component.createMonth(new Date(2026, 9, 1), 1000));
    component.calculateEndingBalances(false);
    (component as any).isInitialized = true;
    component.history.reset((component as any).captureSnapshot());
    component.refreshDirtyState();

    expect(component.hasUnsavedChanges).toBeFalse();
    expect(component.canUndo).toBeFalse();
    expect(component.canRedo).toBeFalse();

    // Edit income and commit
    component.months.at(0).get('income')?.setValue(12000);
    component.calculateEndingBalances();
    component.commitHistory();

    expect(component.hasUnsavedChanges).toBeTrue();
    expect(component.canUndo).toBeTrue();
    expect(component.months.at(0).get('endingBalance')?.value).toBe(13000);

    // Undo reverts to baseline and clears dirty state
    component.undo();
    expect(component.months.at(0).get('income')?.value).toBe(0);
    expect(component.months.at(0).get('endingBalance')?.value).toBe(1000);
    expect(component.hasUnsavedChanges).toBeFalse();
    expect(component.canRedo).toBeTrue();

    // Redo restores the edit and marks dirty again
    component.redo();
    expect(component.months.at(0).get('income')?.value).toBe(12000);
    expect(component.hasUnsavedChanges).toBeTrue();

    // Saving clears dirty state while preserving undo history
    spyOn(TestBed.inject(CashFlowService), 'save').and.returnValue(of({ months: [] }));
    component.save(true);
    expect(component.hasUnsavedChanges).toBeFalse();
    expect(component.canUndo).toBeTrue();
  });

  it('prompts on canDeactivate when dirty and resolves based on user choice', () => {
    component.months.clear();
    component.months.push(component.createMonth(new Date(2026, 9, 1), 1000));
    (component as any).isInitialized = true;
    component.history.reset((component as any).captureSnapshot());
    component.refreshDirtyState();

    expect(component.canDeactivate()).toBeTrue();

    component.months.at(0).get('income')?.setValue(5000);
    component.calculateEndingBalances();
    component.commitHistory();
    expect(component.hasUnsavedChanges).toBeTrue();

    const result$ = component.canDeactivate();
    expect(typeof result$).not.toBe('boolean');
    expect(component.pendingLeavePrompt).toBeTrue();

    let allowed: boolean | undefined;
    (result$ as any).subscribe((v: boolean) => allowed = v);
    component.resolveLeave(false);
    expect(allowed).toBeFalse();
    expect(component.pendingLeavePrompt).toBeFalse();
  });

  it('allows deactivation unconditionally in simulation mode', () => {
    component.isSimulation = true;
    component.hasUnsavedChanges = true;
    expect(component.canDeactivate()).toBeTrue();
  });

  it('refreshes cards view when months are populated in cards mode', () => {
    component.viewMode.set('cards');
    fixture.detectChanges();

    component.months.clear();
    component.months.push(component.createMonth(new Date(2026, 10, 1), 2500));
    component.months.at(0).get('income')?.setValue(10000);
    component.calculateEndingBalances(false);
    fixture.detectChanges();

    const card = fixture.nativeElement.querySelector('.active-month-card');
    expect(card).toBeTruthy();
    expect(card.textContent).toContain('12,500');
  });
});
