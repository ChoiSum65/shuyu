import { statusLabel, type Book } from '@shuyu/client-core'

Component({
  properties: {
    status: { type: String, value: 'DRIFT_READY' },
    customText: { type: String, value: '' },
    large: { type: Boolean, value: false },
  },

  data: {
    text: '可排队',
    tone: 'ready',
  },

  observers: {
    'status, customText'(status: string, customText: string) {
      const text = customText || statusLabel[status as Book['publicStatus']] || status
      let tone = 'ready'
      if (status === 'UNLISTED' || status === 'TREASURED') tone = 'ended'
      else if (status === 'DRIFT_TRANSIT') tone = 'sending'
      else if (status === 'DRIFT_READING' || status === 'LOAN_OUT') tone = 'busy'
      this.setData({ text, tone })
    },
  },
})
