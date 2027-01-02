const svg = (body: React.ReactNode, size = 16): React.JSX.Element => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4"
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {body}
  </svg>
)

export const ChevronIcon = (): React.JSX.Element => svg(<path d="M6 4l4 4-4 4" />, 12)
export const CloseIcon = (): React.JSX.Element => svg(<path d="M4.5 4.5l7 7M11.5 4.5l-7 7" />, 12)
export const StopIcon = (): React.JSX.Element => svg(<rect x="4" y="4" width="8" height="8" rx="1.5" fill="currentColor" />)
export const RestartIcon = (): React.JSX.Element => svg(<path d="M13 8a5 5 0 1 1-1.6-3.7M13 2.5v2.6h-2.6" />)
export const TableIcon = (): React.JSX.Element =>
  svg(<><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M6.5 6.5V13" /></>, 14)
export const EnvironmentIcon = (): React.JSX.Element =>
  svg(<><path d="M6.5 4h7M6.5 8h7M6.5 12h7" /><path d="M3 4h.01M3 8h.01M3 12h.01" strokeWidth="2" /></>, 14)
export const PictureIcon = (): React.JSX.Element =>
  svg(<><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M2.5 11l3-3 2.5 2.5 2-2 3.5 3" /><circle cx="10.5" cy="5.8" r=".6" /></>, 14)
export const FilterIcon = (): React.JSX.Element => svg(<path d="M2.5 4.5h11M4.5 8h7M6.5 11.5h3" />)
