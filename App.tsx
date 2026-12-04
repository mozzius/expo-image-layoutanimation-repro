import {memo, useCallback, useEffect, useRef, useState} from 'react'
import {
  LayoutAnimation,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native'
import {Image} from 'expo-image'
import {StatusBar} from 'expo-status-bar'

// Reveals the images automatically with and without LayoutAnimation and logs
// the results. Set to false to try it by hand.
const AUTO_RUN = false

const IMAGE_COUNT = 3
const ANIMATION_MS = 3000

const animationConfig = {
  duration: ANIMATION_MS,
  create: {type: 'easeInEaseOut' as const, property: 'opacity' as const},
  update: {type: 'easeInEaseOut' as const},
  delete: {type: 'easeInEaseOut' as const, property: 'opacity' as const},
}

type Stats = {
  loadStart: number
  load: number
  error: number
  loadAt: number | null
  lastError?: string
}

type Run = {
  id: number
  layoutAnimation: boolean
  startedAt: number
  stats: Stats[]
  logged?: boolean
}

export default function App() {
  const [useLayoutAnimation, setUseLayoutAnimation] = useState(true)
  const [run, setRun] = useState<Run | null>(null)
  const runRef = useRef<Run | null>(null)
  const [, forceRender] = useState(0)

  function reveal(layoutAnimation: boolean) {
    const next: Run = {
      id: Date.now(),
      layoutAnimation,
      startedAt: performance.now(),
      stats: Array.from({length: IMAGE_COUNT}, () => ({
        loadStart: 0,
        load: 0,
        error: 0,
        loadAt: null,
      })),
    }
    runRef.current = next
    if (layoutAnimation) {
      LayoutAnimation.configureNext(animationConfig)
    }
    setRun(next)
  }

  function hide() {
    runRef.current = null
    setRun(null)
  }

  // Stable, so the 100 ms counter refresh below never re-renders the images.
  const onEvent = useCallback(
    (index: number, type: 'loadStart' | 'load' | 'error', message?: string) => {
      const current = runRef.current
      if (!current) return
      const stats = current.stats[index]
      stats[type]++
      if (message) stats.lastError = message
      if (type === 'load' && stats.loadAt === null) {
        stats.loadAt = Math.round(performance.now() - current.startedAt)
      }
      if (current.stats.every(s => s.loadAt !== null)) {
        logSummary(current)
      }
    },
    [],
  )

  useEffect(() => {
    const interval = setInterval(() => forceRender(n => n + 1), 100)
    return () => clearInterval(interval)
  }, [])

  useEffect(() => {
    if (!AUTO_RUN) return
    let cancelled = false
    const wait = (ms: number) => new Promise(r => setTimeout(r, ms))
    async function autoRun() {
      await wait(2000)
      for (const layoutAnimation of [true, false, true, false]) {
        if (cancelled) return
        reveal(layoutAnimation)
        await wait(ANIMATION_MS + 5000)
        const current = runRef.current
        if (current && current.stats.some(s => s.loadAt === null)) {
          logSummary(current, 'TIMED OUT')
        }
        hide()
        await wait(1000)
      }
      console.log('[repro] auto run done')
    }
    autoRun()
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <View style={styles.container}>
      <StatusBar style="auto" />
      <View style={styles.controls}>
        <View style={styles.row}>
          <Text style={styles.label}>Use LayoutAnimation</Text>
          <Switch
            value={useLayoutAnimation}
            onValueChange={setUseLayoutAnimation}
          />
        </View>
        <Pressable
          style={styles.button}
          onPress={() => (run ? hide() : reveal(useLayoutAnimation))}
        >
          <Text style={styles.buttonText}>
            {run ? 'Hide images' : 'Reveal images'}
          </Text>
        </Pressable>
        <Text style={styles.stats}>
          {runRef.current
            ? runRef.current.stats
                .map(
                  (s, i) =>
                    `#${i}: onLoadStart ×${s.loadStart}, onLoad ×${s.load}, onError ×${s.error}` +
                    (s.loadAt !== null ? ` at ${s.loadAt} ms` : ''),
                )
                .join('\n')
            : 'Tap “Reveal images”'}
        </Text>
      </View>
      {run && (
        <ScrollView contentContainerStyle={styles.images}>
          {run.stats.map((_, i) => (
            <RemoteImage
              key={`${run.id}-${i}`}
              seed={`${run.id}-${i}`}
              index={i}
              onEvent={onEvent}
            />
          ))}
        </ScrollView>
      )}
    </View>
  )
}

const RemoteImage = memo(function RemoteImage({
  seed,
  index,
  onEvent,
}: {
  seed: string
  index: number
  onEvent: (
    index: number,
    type: 'loadStart' | 'load' | 'error',
    message?: string,
  ) => void
}) {
  return (
    <Image
      // A new seed per reveal so nothing is cached.
      source={{uri: `https://picsum.photos/seed/${seed}/1200/1200`}}
      cachePolicy="none"
      style={styles.image}
      onLoadStart={() => onEvent(index, 'loadStart')}
      onLoad={() => onEvent(index, 'load')}
      onError={e => onEvent(index, 'error', e.error)}
    />
  )
})

function logSummary(run: Run, note = '') {
  if (run.logged) return
  run.logged = true
  const perImage = run.stats
    .map(
      s =>
        `onLoadStart=${s.loadStart} onLoad=${s.load} onError=${s.error} loadAt=${s.loadAt ?? '-'}ms` +
        (s.lastError ? ` lastError=${JSON.stringify(s.lastError)}` : ''),
    )
    .join(' | ')
  console.log(
    `[repro] layoutAnimation=${run.layoutAnimation} animationMs=${
      run.layoutAnimation ? ANIMATION_MS : 0
    } ${note} :: ${perImage}`,
  )
}

const styles = StyleSheet.create({
  container: {flex: 1, backgroundColor: '#fff', paddingTop: 70},
  controls: {paddingHorizontal: 20, gap: 12},
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  label: {fontSize: 16},
  button: {
    backgroundColor: '#1083fe',
    borderRadius: 999,
    paddingVertical: 12,
    alignItems: 'center',
  },
  buttonText: {color: '#fff', fontSize: 16, fontWeight: '600'},
  stats: {fontFamily: 'Menlo', fontSize: 12, minHeight: 50},
  images: {padding: 20, gap: 12},
  image: {width: '100%', aspectRatio: 1, backgroundColor: '#eee'},
})
