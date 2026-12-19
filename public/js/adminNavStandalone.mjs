import {mountAdminNav} from './adminNav.mjs';
import {signOutAdmin} from './services/authService.js';

mountAdminNav(document.querySelector('[data-admin-navigation]'), {
  async onLogout() {
    await signOutAdmin();
    location.replace('login.html');
  },
});
