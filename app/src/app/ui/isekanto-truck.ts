import { Component } from '@angular/core';

/** O caminhãozinho do Isekanto, com o mesmo desenho do site. */
@Component({
  selector: 'app-isekanto-truck',
  host: { class: 'block', 'aria-hidden': 'true' },
  template: `
    <svg viewBox="0 0 64 64" class="block h-full w-full overflow-visible" fill="#f1eee6">
      <clipPath id="truck-l"><circle cx="18" cy="38" r="6.8" /></clipPath>
      <clipPath id="truck-r"><circle cx="46" cy="38" r="6.8" /></clipPath>
      <rect x="11.5" y="53.5" width="10" height="8.5" rx="2.5" />
      <rect x="42.5" y="53.5" width="10" height="8.5" rx="2.5" />
      <g transform="rotate(-6 32 54)">
        <path fill="#1b1a1f" d="M17 7H47L55 32V47H9V32Z" />
        <circle cx="18" cy="38" r="6.2" fill="#ffd84d" />
        <circle cx="46" cy="38" r="6.2" fill="#ffd84d" />
        <g fill="#1b1a1f">
          <g clip-path="url(#truck-l)"><rect x="10" y="8.5" width="16" height="30" /></g>
          <g clip-path="url(#truck-r)">
            <rect x="36" y="4" width="20" height="30" transform="rotate(-14 46 38)" />
          </g>
        </g>
        <path
          d="M3.5 17.5H8.5V27H5.5C4 27 3 26 3 24.5V18.5C3 18 3.2 17.5 3.5 17.5ZM60.5 17.5H55.5V27H58.5C60 27 61 26 61 24.5V18.5C61 18 60.8 17.5 60.5 17.5Z"
        />
        <path
          fill-rule="evenodd"
          d="M18 3H46C49 3 50.5 4.5 51.2 7L56.3 26C56.8 28 57 29.5 57 31.5V48H7V31.5C7 29.5 7.2 28 7.7 26L12.8 7C13.5 4.5 15 3 18 3ZM18 8.5 13.8 25H50.2L46 8.5ZM9.8 38a8.2 8.2 0 1 0 16.4 0 8.2 8.2 0 1 0-16.4 0ZM37.8 38a8.2 8.2 0 1 0 16.4 0 8.2 8.2 0 1 0-16.4 0ZM28 43.5 36.5 42V45L28 46.5Z"
        />
        <rect x="4.5" y="50" width="55" height="6" rx="2" />
      </g>
    </svg>
  `,
})
export class IsekantoTruck {}
