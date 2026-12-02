import { CONFIG } from '../config.js'

export interface SmsMessage {
  to: string
  body: string
  category: 'EPILA_ALERT' | 'APPOINTMENT' | 'ADVISORY' | 'AUTH_OTP'
}

export interface SmsDispatchResult {
  dispatched: boolean
  provider: string
  messageId: string
}

export interface ISmsGateway {
  sendSms(msg: SmsMessage): Promise<SmsDispatchResult>
}

class ModularSmsService implements ISmsGateway {
  public recentDispatches: (SmsMessage & { messageId: string; sentAt: string; provider: string })[] = []

  private normalizePhMobile(raw: string): string | null {
    const digits = raw.replace(/\D/g, '')
    if (/^09\d{9}$/.test(digits)) return '+63' + digits.slice(1)
    if (/^639\d{9}$/.test(digits)) return '+' + digits
    return null
  }

  async sendSms(msg: SmsMessage): Promise<SmsDispatchResult> {
    const normalized = this.normalizePhMobile(msg.to)
    const messageId = `sms_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`
    if (!normalized) {
      return { dispatched: false, provider: CONFIG.sms.provider, messageId }
    }

    if (CONFIG.sms.provider === 'semaphore' && CONFIG.sms.apiKey) {
      try {
        const resp = await fetch('https://api.semaphore.co/api/v4/messages', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            apikey: CONFIG.sms.apiKey,
            number: normalized,
            message: msg.body,
            sendername: CONFIG.sms.senderName,
          }),
        })
        if (resp.ok) {
          this.record(normalized, msg, messageId, 'semaphore')
          return { dispatched: true, provider: 'semaphore', messageId }
        }
      } catch {
        // Degrade gracefully without crashing main workflow
      }
    } else if (CONFIG.sms.provider === 'webhook' && CONFIG.sms.webhookUrl) {
      try {
        const resp = await fetch(CONFIG.sms.webhookUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ to: normalized, body: msg.body, sender: CONFIG.sms.senderName, category: msg.category }),
        })
        if (resp.ok) {
          this.record(normalized, msg, messageId, 'webhook')
          return { dispatched: true, provider: 'webhook', messageId }
        }
      } catch {
        // Degrade gracefully
      }
    }

    // Console / audit adapter mode (ready for third-party PH SMS credentials)
    this.record(normalized, msg, messageId, 'console-audit')
    return { dispatched: true, provider: 'console-audit', messageId }
  }

  private record(to: string, msg: SmsMessage, messageId: string, provider: string) {
    this.recentDispatches.unshift({ ...msg, to, messageId, provider, sentAt: new Date().toISOString() })
    if (this.recentDispatches.length > 100) this.recentDispatches.pop()
  }
}

export const smsService = new ModularSmsService()
