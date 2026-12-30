import { useState } from 'react'
import type { Layout } from '../engine/rules'
import { Advisor } from './Advisor'
import { Home } from './Home'
import { Play } from './Play'
import { Setup } from './Setup'
import { loadSettings, saveSettings } from './settings'
import { AdvisorSave, PlaySave, loadAdvisor, loadPlay, saveAdvisor } from './storage'

type Screen = 'home' | 'setup' | 'play' | 'advisor'

export function App() {
  const [settings, setSettings] = useState(loadSettings)
  const [screen, setScreen] = useState<Screen>('home')
  const [mode, setMode] = useState<'play' | 'advisor'>('play')
  const [layout, setLayout] = useState<Layout>()
  const [resume, setResume] = useState<PlaySave>()
  const [advice, setAdvice] = useState<AdvisorSave>()
  // a new number remounts the game screen, so each game starts from clean state
  const [round, setRound] = useState(0)
  const open = (s: Screen) => { setRound((r) => r + 1); setScreen(s) }

  if (screen === 'setup') {
    return (
      <Setup rules={settings.rules} initial={layout} startLabel={mode === 'play' ? '开始对局' : '开始录入'} onBack={() => setScreen('home')}
        onStart={(l) => {
          setLayout(l)
          if (mode === 'play') {
            setResume(undefined)
            return open('play')
          }
          const fresh: AdvisorSave = { layout: l, rules: settings.rules, first: settings.advFirst === 'me' ? 0 : 1, events: [], marks: {} }
          saveAdvisor(fresh)
          setAdvice(fresh)
          open('advisor')
        }} />
    )
  }
  if (screen === 'play' && (layout || resume)) {
    return <Play key={round} settings={settings} layout={layout ?? resume!.layout} resume={resume} onExit={() => setScreen('home')} onAgain={() => { setMode('play'); setScreen('setup') }} />
  }
  if (screen === 'advisor' && advice) {
    return <Advisor key={round} settings={settings} save={advice} onExit={() => setScreen('home')} />
  }
  const savedPlay = loadPlay(), savedAdvice = loadAdvisor()
  return (
    <Home mode={mode} setMode={setMode} settings={settings} onChange={(s) => { setSettings(s); saveSettings(s) }}
      onStart={() => setScreen('setup')}
      onResumePlay={savedPlay ? () => { setResume(savedPlay); open('play') } : undefined}
      onResumeAdvice={savedAdvice ? () => { setAdvice(savedAdvice); open('advisor') } : undefined} />
  )
}
