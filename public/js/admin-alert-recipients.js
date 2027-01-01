import { getSupabaseClient } from './config/supabaseConfig.js';
import { getCurrentSessionUser, signOutAdmin } from './services/authService.js';
import { mountAlertRecipients } from './adminAlertRecipients.mjs';
import { mountAdminPhoneAlerts } from './adminPhoneAlerts.mjs';
import { mountAdminMessenger } from './adminMessenger.mjs';
import { ALERT_CONFIG } from './alertConfig.mjs';
import { APP_CONFIG } from './config/appConfig.js';
import { mountAdminNav } from './adminNav.mjs';

async function rpc(name, params) {
  const client = getSupabaseClient();
  if (!client) throw new Error('backend unavailable');
  const { data, error } = await client.rpc(name, params);
  if (error) throw error;
  return data;
}

async function boot() {
  const user = await getCurrentSessionUser();
  if (user?.app_metadata?.role !== 'admin') {
    if (user) await signOutAdmin();
    location.replace('login.html');
    return;
  }
  mountAdminNav(document.querySelector('[data-admin-navigation]'), {
    async onLogout() {
      await signOutAdmin();
      location.replace('login.html');
    },
  });
  const phone = mountAdminPhoneAlerts(document, {
    status: () => rpc('pf_phone_admin_status'),
    link: label => rpc('pf_phone_admin_link', { p_label: label }),
    disable: label => rpc('pf_phone_admin_disable', { p_label: label }),
  });
  void mountAdminMessenger(document.querySelector('[data-messenger]'), { bot: ALERT_CONFIG.TELEGRAM_BOT,
    ready: async () => (await fetch(`${APP_CONFIG.SUPABASE_URL}/functions/v1/telegram-bot`, { credentials: 'omit' })).ok,
    call: action => rpc('pf_admin_messenger', { p_action: action }) });
  mountAlertRecipients(document, {
    list: () => rpc('admin_alert_list'),
    invite: (name, label = null) => rpc('admin_alert_invite', { p_name: name, p_label: label }),
    stop: label => rpc('admin_alert_stop', { p_label: label }),
  }, { phone });
}

boot().catch(() => location.replace('login.html'));
