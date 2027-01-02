import { Component, inject } from '@angular/core';
import { DialogFocus } from '../dialog-focus';
import { DataStore } from '../state/data.store';

/** Escolha do perfil da Crunchyroll, para contas divididas entre várias pessoas. */
@Component({
  selector: 'app-profile-dialog',
  imports: [DialogFocus],
  templateUrl: './profile-dialog.html',
})
export class ProfileDialog {
  protected readonly data = inject(DataStore);
}
