import { useEffect, useRef, useState } from 'react'

// The browser owns microphone permission and recognition. Nothing is submitted here.
interface SpeechInput {
  lang: string
  continuous: boolean
  interimResults: boolean
  onresult: (event: { results: SpeechRecognitionResultList }) => void
  onend: () => void
  onerror: (event: { error: string }) => void
  start(): void
  stop(): void
  abort(): void
}

function recognizer() {
  const browser = window as Window & {
    SpeechRecognition?: new () => SpeechInput
    webkitSpeechRecognition?: new () => SpeechInput
  }
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition
}

export function speechError(code: string) {
  switch (code) {
    case 'not-allowed':
    case 'service-not-allowed':
      return '无法使用麦克风。可在浏览器中允许语音识别，或继续打字。'
    case 'audio-capture':
      return '没有找到可用的麦克风，请检查设备或继续打字。'
    case 'no-speech':
      return '没听清，请重试或继续打字。'
    case 'network':
      return '语音服务连接失败，请检查网络或继续打字。'
    default:
      return '听写暂不可用，请继续打字。'
  }
}

export function transcript(original: string, results: SpeechRecognitionResultList) {
  // Some browsers revise interim hypotheses in place. Always start from the original draft.
  const spoken = Array.from(results, segment => segment[0]?.transcript ?? '').join('')
  return (original + spoken).slice(0, 8000)
}

export function useDictation(draft: string, update: (text: string) => void) {
  const [phase, setPhase] = useState<'idle' | 'active' | 'stopping'>('idle')
  const [notice, setNotice] = useState('')
  const session = useRef<SpeechInput | null>(null)
  const available = Boolean(recognizer())

  useEffect(() => () => {
    const current = session.current
    session.current = null
    current?.abort()
  }, [])

  // Some engines may never dispatch end if the speech service loses connectivity.
  useEffect(() => {
    if (phase !== 'stopping') return
    const timer = setTimeout(() => {
      const current = session.current
      if (!current) return
      current.onend()
      current.abort()
      setNotice('听写已停止，请检查文字后再提交。')
    }, 4000)
    return () => clearTimeout(timer)
  }, [phase])

  function start() {
    const Recognition = recognizer()
    if (!Recognition || session.current) return
    setNotice('')
    try {
      const speech = new Recognition()
      speech.lang = 'zh-CN'
      speech.continuous = true
      speech.interimResults = true
      session.current = speech
      speech.onresult = ({results}) => {
        if (session.current !== speech) return
        const value = transcript(draft, results)
        update(value)
        if (value.length >= 8000) {
          setNotice('已达到 8000 字输入上限，听写已停止。')
          stop()
        }
      }
      speech.onend = () => {
        if (session.current !== speech) return
        session.current = null
        setPhase('idle')
      }
      speech.onerror = event => {
        if (session.current !== speech) return
        setNotice(speechError(event.error))
        speech.onend()
      }
      setPhase('active')
      speech.start()
    } catch {
      session.current = null
      setPhase('idle')
      setNotice(speechError('start'))
    }
  }

  function stop() {
    const speech = session.current
    if (!speech) return
    setPhase('stopping')
    try { speech.stop() }
    catch { speech.onend() }
  }

  return { available, active: phase !== 'idle', stopping: phase === 'stopping',
    start, stop, notice, clear: () => setNotice('') }
}
