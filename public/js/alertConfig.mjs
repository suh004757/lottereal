// Public values only: the domain-restricted Kakao REST API key and the alert signing public key.
export const ALERT_CONFIG = Object.freeze({
  VAPID_PUBLIC_KEY: 'BAq2Q2XeICo8e6efZj9sq-x7pVKhtpkgCdJgatsak6rjkEb4qcr1Vv8oDYDZYaX0XNEKL3qPc28kuE4e0e0FE-4',
  KAKAO_REST_API_KEY: '3484a7121fdb9fababea61601369df8c',
  REDIRECT_URI: 'https://lottes.co.kr/admin/alert-connect.html',
  SCOPE: 'talk_message',
  TELEGRAM_BOT: '', // The bot's public name. Empty until the owner has made the bot.
});
