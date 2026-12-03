import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormBuilder, ReactiveFormsModule } from '@angular/forms';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { CashFlowCardsComponent } from './cash-flow-cards.component';
import { InstallmentService } from '../../../services/installment.service';

describe('CashFlowCardsComponent', () => {
  let component: CashFlowCardsComponent;
  let fixture: ComponentFixture<CashFlowCardsComponent>;
  let fb: FormBuilder;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [
        CashFlowCardsComponent,
        ReactiveFormsModule,
        NoopAnimationsModule,
        TranslateModule.forRoot()
      ],
      providers: [
        InstallmentService
      ]
    }).compileComponents();

    fb = TestBed.inject(FormBuilder);
    fixture = TestBed.createComponent(CashFlowCardsComponent);
    component = fixture.componentInstance;

    // Create 3 sample months: previous month, current month, next month
    const now = new Date();
    const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const currMonthDate = new Date(now.getFullYear(), now.getMonth(), 1);
    const nextMonthDate = new Date(now.getFullYear(), now.getMonth() + 1, 1);

    component.months = fb.array([
      fb.group({
        month: [prevMonthDate],
        startingBalance: [10000],
        income: [15000],
        mortgagePayment: [4000],
        loanPayment: [1000],
        installmentsPayment: [500],
        additionalIncomes: fb.array([
          fb.group({ description: ['Freelance'], amount: [2000] })
        ]),
        regularExpenses: fb.array([
          fb.group({ description: ['Groceries'], amount: [3000], category: ['food'] })
        ]),
        specialExpenses: fb.array([
          fb.group({ description: ['Vacation'], amount: [1500], category: ['vacation'] })
        ]),
        endingBalance: [17000],
        expanded: [false],
        expandedSpecial: [false],
        expandedAdditionalIncomes: [false],
        rowColor: [null]
      }),
      fb.group({
        month: [currMonthDate],
        startingBalance: [17000],
        income: [15000],
        mortgagePayment: [4000],
        loanPayment: [1000],
        installmentsPayment: [500],
        additionalIncomes: fb.array([]),
        regularExpenses: fb.array([]),
        specialExpenses: fb.array([]),
        endingBalance: [26500],
        expanded: [false],
        expandedSpecial: [false],
        expandedAdditionalIncomes: [false],
        rowColor: [null]
      }),
      fb.group({
        month: [nextMonthDate],
        startingBalance: [26500],
        income: [16000],
        mortgagePayment: [4000],
        loanPayment: [1000],
        installmentsPayment: [0],
        additionalIncomes: fb.array([]),
        regularExpenses: fb.array([]),
        specialExpenses: fb.array([]),
        endingBalance: [37500],
        expanded: [false],
        expandedSpecial: [false],
        expandedAdditionalIncomes: [false],
        rowColor: [null]
      })
    ]);

    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  it('should automatically select current month index on init', () => {
    // Current month was provided at index 1
    expect(component.currentIndex()).toBe(1);
    expect(component.isCurrentMonth(1)).toBeTrue();
    expect(component.isCurrentMonth(0)).toBeFalse();
  });

  it('should navigate to next and previous months within bounds', () => {
    // Start at current month (index 1)
    expect(component.currentIndex()).toBe(1);

    component.nextMonth();
    expect(component.currentIndex()).toBe(2);

    // Cannot advance past the end
    component.nextMonth();
    expect(component.currentIndex()).toBe(2);

    // Go back
    component.prevMonth();
    expect(component.currentIndex()).toBe(1);

    component.prevMonth();
    expect(component.currentIndex()).toBe(0);

    // Cannot go below 0
    component.prevMonth();
    expect(component.currentIndex()).toBe(0);
  });

  it('should jump to a specific month index with goToMonth', () => {
    component.goToMonth(2);
    expect(component.currentIndex()).toBe(2);

    component.goToCurrentMonth();
    expect(component.currentIndex()).toBe(1);
  });

  it('should trigger nextMonth on leftward touch swipe', () => {
    component.currentIndex.set(0);

    // Simulate swipe left (deltaX = -80, deltaY = 0)
    component.onTouchStart({
      touches: [{ clientX: 200, clientY: 100 }]
    } as unknown as TouchEvent);

    component.onTouchMove({
      touches: [{ clientX: 120, clientY: 100 }]
    } as unknown as TouchEvent);

    component.onTouchEnd();

    expect(component.currentIndex()).toBe(1);
  });

  it('should trigger prevMonth on rightward touch swipe', () => {
    component.currentIndex.set(2);

    // Simulate swipe right (deltaX = +80, deltaY = 0)
    component.onTouchStart({
      touches: [{ clientX: 100, clientY: 100 }]
    } as unknown as TouchEvent);

    component.onTouchMove({
      touches: [{ clientX: 180, clientY: 100 }]
    } as unknown as TouchEvent);

    component.onTouchEnd();

    expect(component.currentIndex()).toBe(1);
  });

  it('should ignore touch gestures if vertical movement dominates (scroll)', () => {
    component.currentIndex.set(1);

    // Simulate vertical scroll (deltaX = 20, deltaY = 150)
    component.onTouchStart({
      touches: [{ clientX: 100, clientY: 100 }]
    } as unknown as TouchEvent);

    component.onTouchMove({
      touches: [{ clientX: 120, clientY: 250 }]
    } as unknown as TouchEvent);

    component.onTouchEnd();

    // Index must not change
    expect(component.currentIndex()).toBe(1);
  });

  it('should calculate income, expenses, and savings correctly', () => {
    // Month 0 has:
    // Income: 15000 + Additional: 2000 = 17000
    // Expenses: mortgage(4000) + loan(1000) + installments(500) + regular(3000) + special(1500) = 10000
    // Savings: 17000 - 10000 = 7000
    expect(component.getTotalIncome(0)).toBe(17000);
    expect(component.getTotalExpenses(0)).toBe(10000);
    expect(component.getSavings(0)).toBe(7000);
    expect(component.getBarWidth(17000, 0)).toBe(100);
    expect(component.getBarWidth(10000, 0)).toBeCloseTo((10000 / 17000) * 100, 1);
  });

  it('should update rowColor and collapse sections when green color is selected', () => {
    spyOn(component.colorRow, 'emit');
    spyOn(component.calculate, 'emit');

    const month0 = component.months.at(0);
    month0.get('expanded')?.setValue(true);
    month0.get('expandedSpecial')?.setValue(true);

    component.setRowColor(month0, '#dcfce7'); // Green

    expect(month0.get('rowColor')?.value).toBe('#dcfce7');
    expect(month0.get('expanded')?.value).toBeFalse();
    expect(month0.get('expandedSpecial')?.value).toBeFalse();
    expect(component.colorRow.emit).toHaveBeenCalledWith({ monthCtrl: month0, index: component.currentIndex() });
    expect(component.calculate.emit).toHaveBeenCalled();
  });
});

