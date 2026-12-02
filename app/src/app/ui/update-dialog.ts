import { Component, inject } from '@angular/core';
import { DialogFocus } from '../dialog-focus';
import { UpdateService } from '../update.service';

/** Aviso de versão nova do app, com download e instalação. */
@Component({
  selector: 'app-update-dialog',
  imports: [DialogFocus],
  templateUrl: './update-dialog.html',
})
export class UpdateDialog {
  protected readonly update = inject(UpdateService);
}
