import { ChangeDetectionStrategy, Component, Output, EventEmitter } from '@angular/core';

import { TranslateModule } from '@ngx-translate/core';
import { MatIconModule } from '@angular/material/icon';

@Component({
  selector: 'app-installments-empty-state',
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [TranslateModule, MatIconModule],
  templateUrl: './installments-empty-state.component.html',
  styleUrl: './installments-empty-state.component.scss'
})
export class InstallmentsEmptyStateComponent {
  @Output() openAdd = new EventEmitter<void>();

  constructor() { }
}