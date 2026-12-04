import { Component, OnInit, ViewChild, ElementRef, AfterViewChecked, inject, signal, computed, ChangeDetectionStrategy, DestroyRef, effect, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormControl } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MatTooltipModule } from '@angular/material/tooltip';
import { MatIconModule } from '@angular/material/icon';
import { extractServerMessage } from '../../../interceptors/http.interceptor';
import { AiChatError, AiInsight, AiService, AiUsage, ChatMessage, FinancialSummary, InsightType, InsightsDashboard, ScenarioRequest, ScenarioResult } from '../../../services/ai.service';
import { ChatUsageMeterComponent } from './chat-usage-meter.component';
import { contextMeter, quotaMeter } from './chat-usage';
import { ConversationService, Conversation } from '../../../services/conversation.service';
import { LanguageService } from '../../../services/language.service';
import { CashFlowService } from '../../../services/cash-flow.service';
import { AiSankeyDiagramComponent } from './ai-sankey-diagram.component';
import { ExpensePieChartComponent } from '../../cash-flow/expense-pie-chart/expense-pie-chart.component';
import { CashFlowChartsComponent } from '../cash-flow-charts/cash-flow-charts.component';
import { MonthData } from '../../../models/cash-flow.model'; // Import shared MonthData
import { InstallmentService } from '../../../services/installment.service';
import { ThemeService } from '../../../services/theme.service';
import { InvestmentService } from '../../../services/investment.service';
import { AiReportService, AiReport } from '../../../services/ai-report.service';
import { Subscription, take } from 'rxjs';
import { toSignal, toObservable } from '@angular/core/rxjs-interop';

type ActiveTab = 'chat' | 'analysis' | 'scenario' | 'dashboard' | 'archive';
type DashboardView = 'overview' | 'sankey' | 'pie';

@Component({
  selector: 'app-ai-assistant',
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, TranslateModule, MatTooltipModule, MatIconModule, AiSankeyDiagramComponent, ExpensePieChartComponent, CashFlowChartsComponent, ChatUsageMeterComponent], // ReactiveFormsModule already here
  templateUrl: './ai-assistant.component.html',
  styleUrl: './ai-assistant.component.scss'
})
export class AiAssistantComponent implements OnInit, AfterViewChecked {
  @ViewChild('chatContainer') private chatContainer!: ElementRef;

  activeTab = signal<ActiveTab>('chat');

  // Summary
  summary = signal<FinancialSummary | null>(null);
  summaryLoading = signal(false);

  // Chat
  messages = signal<ChatMessage[]>([]);
  chatControl = new FormControl('', { nonNullable: true });
  chatLoading = signal(false);
  private currentStreamSubscription: Subscription | null = null; // To manage the streaming subscription
  private lastUserQuestion: string | null = null; // Store the last user question for retry

  // Conversations
  conversations = signal<Conversation[]>([]);
  activeConversationId = signal<string | null>(null);

  // Analysis
  analysisText = signal('');
  analysisLoading = signal(false);

  // Scenario
  scenario: ScenarioRequest = { description: '', amount: 0, date: '' };
  scenarioResult = signal<ScenarioResult | null>(null);
  scenarioLoading = signal(false);

  // Archive
  archivedReports = signal<AiReport[]>([]);
  archiveLoading = signal(false);
  archiveFilterType = signal<'all' | 'analysis' | 'insights' | 'scenario'>('all');
  archiveSearchQuery = signal('');
  pendingDeleteReportId = signal<string | null>(null);

  // Dashboard
  realCurrentBalance = signal<number | null>(null);
  totalActiveInstallments = signal(0);
  totalMonthlyInstallmentsPayment = signal(0);
  totalInvestmentsValue = signal(0);
  insights = signal<AiInsight[]>([]);
  insightsLoading = signal(false);
  insightsLoaded = signal(false);
  insightsError = signal<string | null>(null);
  /** האם התובנות האחרונות נשמרו בארכיון (null = עוד לא הופקו) */
  insightsArchived = signal<boolean | null>(null);
  private cashFlowCharts = viewChild(CashFlowChartsComponent);
  aiResponseLang = signal<'he' | 'en'>('he'); // עברית כברירת מחדל
  dashboardView = signal<DashboardView>('overview');

  // Confirmation for deleting chat
  pendingDeleteChatId = signal<string | null>(null);

  // הגישה החדשה: שימוש ב-inject() במקום ב-Constructor
  private ai = inject(AiService);
  private convService = inject(ConversationService);
  private reportService = inject(AiReportService);
  public lang = inject(LanguageService);
  private translate = inject(TranslateService);
  private cashFlowService = inject(CashFlowService);
  private installmentService = inject(InstallmentService); // Inject InstallmentService
  private investmentService = inject(InvestmentService); // Inject InvestmentService
  public themeService = inject(ThemeService); // Keep public for template access
  private destroyRef = inject(DestroyRef);

  // effect() must run in an injection context (constructor / field initializer), not in ngOnInit (NG0203).
  // Field initializers (the signals below) run before the constructor body, so they are ready here.
  constructor() {
    // Update realCurrentBalance based on cashFlowMonthsSignal
    // Using effect to react to signal changes
    effect(() => {
      const months = this.cashFlowMonthsSignal();
      const now = new Date();
      const nowStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
      const currentMonth = months.find((m: MonthData) => m.month.startsWith(nowStr)); // Type currentMonth
      if (currentMonth) {
        this.realCurrentBalance.set(currentMonth.endingBalance);
      }
    });

    // Update totalActiveInstallments and totalMonthlyInstallmentsPayment
    effect(() => {
      const items = this.installmentService.items();
      this.totalActiveInstallments.set(items.filter(i => !this.installmentService.getStatus(i).isCompleted).length);
      this.totalMonthlyInstallmentsPayment.set(this.installmentService.totalMonthlyActive()); // Use the computed signal directly
    });

    // Update totalInvestmentsValue
    effect(() => {
      const items = this.investmentsSignal();
      this.totalInvestmentsValue.set((items || []).reduce((sum: number, inv: any) => {
        const snaps = inv.snapshots || [];
        return sum + (snaps[snaps.length - 1]?.value ?? 0);
      }, 0)); // Ensure initial value is 0 for reduce
    });
  }

  private shouldScroll = false; // Moved here to be consistent

  // Chat usage meters: context of the open conversation (incl. the text being typed) and the AI provider quota
  private typedText = toSignal(this.chatControl.valueChanges, { initialValue: '' });
  private usageTimer: ReturnType<typeof setTimeout> | undefined;
  chatContext = computed(() => {
    const usage = this.ai.usage();
    if (!usage) return null;
    return contextMeter(usage.context, this.messages().map(m => m.content), this.typedText().trim());
  });
  chatQuota = computed(() => {
    const usage = this.ai.usage();
    return usage ? quotaMeter(usage, this.chatContext()?.requestTokens ?? 0) : null;
  });

  // Convert Observables to Signals
  conversationsSignal = this.convService.items;
  cashFlowMonthsSignal = toSignal(this.cashFlowService.cashFlowMonths$, { initialValue: [] });
  investmentsSignal = toSignal(this.investmentService.investments$, { initialValue: [] as any[] });

  ngOnInit() {
    this.loadSummary();
    this.convService.load().subscribe();
    this.refreshUsage();
    this.destroyRef.onDestroy(() => clearTimeout(this.usageTimer));

    this.loadDashboardData(); // Initial load for dashboard data
  }

  /** Reloads the meters; while the per-minute token window is partly used, reloads again when it resets. */
  refreshUsage() {
    clearTimeout(this.usageTimer);
    this.ai.loadUsage().subscribe({
      next: (usage: AiUsage) => {
        const tokens = usage.quota?.tokens;
        const wait = tokens && tokens.remaining < tokens.limit ? Date.parse(tokens.resetAt) - Date.now() : 0;
        if (wait > 0) this.usageTimer = setTimeout(() => this.refreshUsage(), wait + 500);
      },
      error: () => { /* meters stay hidden; the interceptor already reported the error */ }
    });
  }

  setTab(tab: ActiveTab) {
    this.activeTab.set(tab);
    if (tab === 'archive') {
      this.loadArchive(); // Load archive data only when archive tab is active
    }
    if (tab === 'dashboard') {
      this.dashboardView.set('overview');
    }
  }

  setDashboardView(view: DashboardView) {
    this.dashboardView.set(view);
  }

  ngAfterViewChecked(): void {
    if (this.shouldScroll && this.chatContainer) { this.scrollToBottom(); this.shouldScroll = false; }
  }

  loadSummary() {
    this.summaryLoading.set(true); // Use .set() for signals
    this.ai.getSummary().subscribe({
      next: s => { this.summary.set(s); this.summaryLoading.set(false); },
      error: () => { this.summaryLoading.set(false); }
    });
  }

  loadDashboardData() {
    // Ensure all necessary data is loaded for the dashboard
    this.loadSummary(); // Summary is already loaded, but good to ensure it's fresh
    if (!this.cashFlowMonthsSignal().length) this.cashFlowService.load().subscribe(); // הגרפים צריכים את חודשי התזרים
    this.installmentService.load().subscribe();
    this.investmentService.load().subscribe({ // Assuming load() returns an Observable and updates its internal signal
      next: (items: any[]) => {
        this.totalInvestmentsValue.set(items.reduce((sum: number, inv: { snapshots?: { value: number }[] }) => { // Explicitly type inv
          const snaps = inv.snapshots || [];
          return sum + (snaps[snaps.length - 1]?.value ?? 0);
        }, 0));
      },
      error: (err) => console.error('Failed to load investments for dashboard:', err)
    });
  }

  loadArchive() {
    this.archiveLoading.set(true);
    this.reportService.loadAll().subscribe({
      next: reports => { this.archivedReports.set(reports); this.archiveLoading.set(false); },
      error: () => { this.archiveLoading.set(false); }
    });
  }

  get filteredReports() {
    return this.archivedReports().filter(report => {
      const matchesType = this.archiveFilterType() === 'all' || report.type === this.archiveFilterType();
      const contentStr = (report.type === 'analysis' || report.type === 'scenario') ? report.content : report.content.join(' ');

      let matchesSearch = !this.archiveSearchQuery() ||
        contentStr.toLowerCase().includes(this.archiveSearchQuery().toLowerCase()) ||
        report.createdAt.includes(this.archiveSearchQuery());

      if (!matchesSearch && report.type === 'scenario') {
        matchesSearch = report.scenarioDetails.description.toLowerCase().includes(this.archiveSearchQuery().toLowerCase());
      }
      return matchesType && matchesSearch;
    });
  }

  confirmDeleteReport(id: string) {
    this.pendingDeleteReportId.set(id);
  }

  cancelDeleteReport() {
    this.pendingDeleteReportId.set(null);
  }

  doDeleteReport() {
    const id = this.pendingDeleteReportId();
    if (id) {
      this.reportService.delete(id).subscribe(() => {
        this.archivedReports.update(reports => reports.filter(r => r.id !== this.pendingDeleteReportId()));
        this.pendingDeleteReportId.set(null);
      });
    }
  }

  toggleAiLang(): void {
    this.aiResponseLang.update(lang => lang === 'he' ? 'en' : 'he');
  }

  /**
   * תובנות AI: שולח לשרת את מה שמוצג בדאשבורד (כרטיסים + גרפי המגמות והתחזית).
   * השרת מוסיף את הסיכום מהמסד, מקבל JSON מהמודל ושומר את התוצאה בארכיון.
   */
  loadInsights() {
    this.insights.set([]);
    this.insightsError.set(null);
    this.insightsArchived.set(null);
    this.insightsLoading.set(true);
    this.insightsLoaded.set(true);

    const dashboard: InsightsDashboard = {
      kpis: {
        balanceToday: this.realCurrentBalance() ?? this.summary()?.currentBalance ?? 0,
        totalInvestments: this.totalInvestmentsValue(),
        activeInstallments: this.totalActiveInstallments(),
        monthlyInstallmentsPayment: this.totalMonthlyInstallmentsPayment(),
      },
      trends: this.cashFlowCharts()?.insightsSnapshot(),
    };

    this.ai.insights(dashboard, this.aiResponseLang()).subscribe({
      next: res => {
        this.insights.set(res.insights);
        this.insightsArchived.set(res.archived);
        this.insightsLoading.set(false);
      },
      error: err => {
        this.insightsError.set(extractServerMessage(err) || this.translate.instant('AI.INSIGHTS_FAILED'));
        this.insightsLoading.set(false);
      }
    });
  }

  insightIcon(type: InsightType): string {
    return { positive: 'bi-check-circle', warning: 'bi-exclamation-triangle', risk: 'bi-shield-exclamation', tip: 'bi-lightbulb' }[type];
  }

  newConversation() {
    this.messages.set([]);
    this.activeConversationId.set(null);
  }

  loadConversation(conv: Conversation) {
    this.activeConversationId.set(conv.id);
    this.messages.set(conv.messages.map(m => ({ ...m, timestamp: new Date(m.timestamp) })));
    this.shouldScroll = true;
  }

  confirmDeleteChat(id: string, event: Event) {
    event.stopPropagation();
    this.pendingDeleteChatId.set(id);
  }

  cancelDeleteChat(): void {
    this.pendingDeleteChatId.set(null); // Use .set() for signals
  }

  doDeleteChat() {
    const id = this.pendingDeleteChatId();
    if (id) {
      this.convService.delete(id).subscribe(() => {
        if (this.activeConversationId() === id) this.newConversation();
        this.pendingDeleteChatId.set(null);
      });
    }
  }

  private saveConversation(): void {
    const title = this.messages().find(m => m.role === 'user')?.content.slice(0, 40) || this.translate.instant('AI.NEW_CHAT_DEFAULT_TITLE'); // Use i18n for default title
    if (this.activeConversationId()) {
      this.convService.update(this.activeConversationId()!, title, this.messages()).subscribe();
    } else {
      this.convService.create(title, this.messages()).subscribe(
        c => this.activeConversationId.set(c.id)
      );
    }
  }

  /**
   * מחזירה את התחזית החל מהחודש הנוכחי בלבד (עד 6 חודשים קדימה)
   */
  get displayForecast(): Array<{ month: string, balance: number }> {
    if (!this.summary()?.forecast || this.summary()!.forecast.length === 0) return [];

    const now = new Date();
    const nowStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;

    // 1. הסרת כפילויות לפי חודש (למשל אם מגיע פעמיים 2029-03) ונרמול הפורמט ל-YYYY-MM
    const uniqueMap = new Map<string, { month: string, balance: number }>(); // Ensure correct type for map values
    this.summary()!.forecast.forEach(f => {
      const monthKey = f.month.trim().substring(0, 7);
      // אם יש כפילות, נשמור את הרשומה האחרונה שמופיעה
      uniqueMap.set(monthKey, { month: monthKey, balance: f.projectedBalance });
    });

    // 2. המרה למערך ומיון כרונולוגי (מהקרוב לרחוק)
    const sorted = Array.from(uniqueMap.values()).sort((a, b) => a.month.localeCompare(b.month));

    // 3. סינון נתונים החל מהחודש הנוכחי והלאה
    const filtered = sorted.filter(f => f.month >= nowStr);

    // 4. החזרת 6 חודשים (אם אין נתונים עתידיים בכלל, נציג את 6 הראשונים הזמינים)
    const result = filtered.length > 0 ? filtered : sorted;
    return result.slice(0, 6);
  }

  handleSuggestion(key: string) {
    // שליפת התרגום עבור המפתח שנבחר והזנתו לשדה הקלט
    this.translate.get(key).subscribe(translatedValue => {
      this.chatControl.setValue(translatedValue);
    });
  }

  sendMessage(questionToAsk?: string) {
    const q = questionToAsk || this.chatControl.value.trim();
    if (!q || this.chatLoading() || this.chatContext()?.level === 'full') return;

    // Cancel any previous ongoing stream
    if (this.currentStreamSubscription) {
      this.currentStreamSubscription.unsubscribe();
      this.currentStreamSubscription = null;
    }

    // If this is a new user input, add it to messages and clear input
    if (!questionToAsk) {
      this.messages.update(msgs => [...msgs, { role: 'user', content: q, timestamp: new Date() }]);
      this.chatControl.setValue('');
    } // userInput is a string, not a signal, so direct assignment is fine

    this.chatLoading.set(true);
    this.chatControl.disable(); // Disable via FormControl
    this.shouldScroll = true;
    this.lastUserQuestion = q; // Store the user's question for retry

    if (questionToAsk && this.messages().length > 0 && this.messages()[this.messages().length - 1].role === 'assistant') {
      this.messages.update(msgs => { msgs.pop(); return msgs; });
    }

    let assistantMsg: ChatMessage | null = null;

    // כל השיחה עד השאלה הנוכחית. השרת מוסיף את הסיכום הפיננסי ושולח מההיסטוריה רק את ההודעות האחרונות שנכנסות לתקציב.
    const history = this.messages().slice(0, -1);

    this.currentStreamSubscription = this.ai.chatStream(q, history, this.aiResponseLang()).subscribe({
      next: (token: string) => {
        if (!assistantMsg) {
          this.chatLoading.set(false);
          assistantMsg = { role: 'assistant', content: token, timestamp: new Date() };
          this.messages.update(msgs => [...msgs, assistantMsg!]);
        } else {
          assistantMsg = { ...assistantMsg, content: assistantMsg.content + token };
          this.messages.update(msgs => [...msgs.slice(0, -1), assistantMsg!]);
        }
        this.shouldScroll = true;
      },
      error: (err: any) => {
        this.chatLoading.set(false);
        this.chatControl.enable(); // Re-enable on error
        // Ensure assistantMsg is initialized if error occurs before first token, and update messages signal
        const errorMessage = err instanceof AiChatError && err.code === 'AI_CONTEXT_FULL'
          ? this.translate.instant('AI.QUESTION_TOO_LONG')
          : this.translate.instant('AI.PARTIAL_RESPONSE_ERROR', { error: extractServerMessage(err) || 'Failed to get response' });

        if (!assistantMsg) {
          assistantMsg = { role: 'assistant', content: `\n\n**${errorMessage}**`, timestamp: new Date() };
          this.messages.update(msgs => [...msgs, assistantMsg!]);
        } else {
          assistantMsg = { ...assistantMsg, content: assistantMsg.content + `\n\n**${errorMessage}**` };
          this.messages.update(msgs => [...msgs.slice(0, -1), assistantMsg!]);
        }
        this.saveConversation();
        this.refreshUsage();
        this.currentStreamSubscription = null; // Clear subscription on error
      },
      complete: () => {
        if (this.chatLoading()) {
          this.chatLoading.set(false);
        }
        this.chatLoading.set(false);
        this.chatControl.enable(); // Re-enable on complete
        this.shouldScroll = true;
        this.messages.update(msgs => [...msgs]); // the streamed text was appended in place: let the context meter see it
        this.saveConversation();
        this.refreshUsage();
        this.lastUserQuestion = null; // Clear on successful completion
        this.currentStreamSubscription = null; // Clear subscription on completion
      }
    });
  }

  retryLastMessage(event: Event) {
    event.preventDefault(); // Prevent default link behavior
    if (this.lastUserQuestion && !this.chatLoading()) {
      this.sendMessage(this.lastUserQuestion);
    }
  }

  runAnalysis() {
    this.analysisLoading.set(true);
    this.analysisText.set('');
    this.ai.getAnalysis().subscribe({
      next: res => {
        this.analysisText.set(res.analysis);
        this.analysisLoading.set(false); // Corrected to use .set()

        // ניסיון שמירה לתיעוד - אם נכשל, רק נדפיס ללוג ולא נפריע למשתמש
        this.reportService.save({
          type: 'analysis',
          content: res.analysis,
          createdAt: new Date().toISOString()
        }).subscribe({
          next: () => console.log('Analysis archived successfully'),
          error: err => console.error('Failed to archive analysis:', err)
        });
      },
      error: err => { this.analysisText.set(`Error: ${extractServerMessage(err) || 'Failed'}`); this.analysisLoading.set(false); }
    });
  }

  runScenario() {
    if (!this.scenario.description || !this.scenario.amount || !this.scenario.date) return;
    this.scenarioLoading.set(true);
    this.scenarioResult.set(null);
    this.ai.simulate(this.scenario).subscribe({
      next: res => {
        this.scenarioResult.set(res);
        this.scenarioLoading.set(false); // Corrected to use .set()
        // ארכוב אוטומטי של תוצאת הסימולטור
        this.reportService.save({
          type: 'scenario',
          content: res.scenarioAnalysis,
          scenarioDetails: { ...res.simulation.scenario },
          createdAt: new Date().toISOString()
        }).subscribe({
          error: err => console.error('Failed to archive scenario analysis:', err)
        });
      },
      error: err => { this.scenarioLoading.set(false); console.error(err); }
    });
  }

  onEnter(event: KeyboardEvent) {
    if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); this.sendMessage(); }
  }

  private scrollToBottom() {
    try { this.chatContainer.nativeElement.scrollTop = this.chatContainer.nativeElement.scrollHeight; } catch { }
  }

  formatText(text: string): string {
    const escaped = String(text ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

    return escaped
      .replace(/\*\*(.*?)\*\*/g, '<strong>$1</strong>') // Bold
      .replace(/\*(.*?)\*/g, '<em>$1</em>') // Italic
      .replace(/^### (.+)$/gm, '<h6 class="fw-bold mt-2 mb-1">$1</h6>') // H3
      .replace(/^## (.+)$/gm, '<h5 class="fw-bold mt-3 mb-1">$1</h5>') // H2
      .replace(/^# (.+)$/gm, '<h4 class="fw-bold mt-3 mb-1">$1</h4>') // H1
      .replace(/\n/g, '<br>'); // Newlines to <br>
  }
}
