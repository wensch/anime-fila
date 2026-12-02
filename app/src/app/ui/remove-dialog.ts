import { Component, inject } from '@angular/core';
import { DialogFocus } from '../dialog-focus';
import { RemovalService } from '../state/removal.service';

/** Conferência do histórico e confirmação/progresso da remoção. */
@Component({
  selector: 'app-remove-dialog',
  imports: [DialogFocus],
  templateUrl: './remove-dialog.html',
})
export class RemoveDialog {
  protected readonly removal = inject(RemovalService);
}
