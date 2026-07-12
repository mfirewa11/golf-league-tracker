'use client'

export default function CopyButton({ text }: { text: string }) {
  return (
    <button
      type="button"
      className="shrink-0 rounded border border-zinc-200 bg-zinc-50 px-2 py-1.5 text-xs text-zinc-600 hover:bg-zinc-100 transition-colors"
      onClick={() => navigator.clipboard.writeText(text)}
    >
      Copy
    </button>
  )
}
