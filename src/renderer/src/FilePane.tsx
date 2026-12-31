import { EditorState, type Text } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { useEffect, useRef } from 'react'
import { editorExtensions, type Language } from './editor'

interface Props {
  text: string
  language: Language
  active: boolean
  onReady(view: EditorView | null): void
  onChange(): void
}

export function FilePane({ text, language, active, onReady, onChange }: Props): React.JSX.Element {
  const host = useRef<HTMLDivElement>(null)
  const view = useRef<EditorView>(null)
  const latest = useRef({ onReady, onChange })
  latest.current = { onReady, onChange }

  // The editor owns its text once it is open, so `text` is only read the first
  // time. Saving under another kind of name rebuilds the editor around `doc`.
  const doc = useRef<Text>(null)
  useEffect(() => {
    const v = new EditorView({
      parent: host.current!,
      state: EditorState.create({ doc: doc.current ?? text, extensions: editorExtensions(language, () => latest.current.onChange()) })
    })
    view.current = v
    latest.current.onReady(v)
    return () => {
      doc.current = v.state.doc
      latest.current.onReady(null)
      v.destroy()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [language])

  useEffect(() => {
    if (!active) return
    view.current?.requestMeasure()
    view.current?.focus()
  }, [active])

  return <div className="pane" hidden={!active} ref={host} />
}
