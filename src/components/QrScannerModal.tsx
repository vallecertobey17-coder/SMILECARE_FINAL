import { useEffect, useId, useRef, useState } from 'react'
import { Camera, ImageUp, QrCode, Search } from 'lucide-react'
import { Html5Qrcode } from 'html5-qrcode'
import { Modal } from './ui'

export function QrScannerModal({
  open,
  onClose,
  onDetected,
}: {
  open: boolean
  onClose: () => void
  onDetected: (code: string) => void
}) {
  const regionId = 'qr-reader-' + useId().replace(/[^a-zA-Z0-9]/g, '')
  const scannerRef = useRef<Html5Qrcode | null>(null)
  const [cameraActive, setCameraActive] = useState(false)
  const [cameraError, setCameraError] = useState('')
  const [manualCode, setManualCode] = useState('')

  useEffect(() => {
    if (!open) return
    let mounted = true
    setCameraError('')

    const startCam = async () => {
      try {
        const html5Qr = new Html5Qrcode(regionId)
        scannerRef.current = html5Qr
        await html5Qr.start(
          { facingMode: 'environment' },
          { fps: 10, qrbox: { width: 230, height: 230 } },
          (decodedText) => {
            if (!mounted) return
            html5Qr.stop().catch(() => undefined)
            onDetected(decodedText.trim())
            onClose()
          },
          () => {
            // Ignore frame-by-frame scan misses
          }
        )
        if (mounted) setCameraActive(true)
      } catch {
        if (mounted) {
          setCameraActive(false)
          setCameraError('Live camera access is unavailable on this device/browser. Upload a QR image or enter the Health ID below.')
        }
      }
    }

    const timer = setTimeout(startCam, 120)
    return () => {
      mounted = false
      clearTimeout(timer)
      if (scannerRef.current) {
        const s = scannerRef.current
        scannerRef.current = null
        if (s.isScanning) {
          s.stop().catch(() => undefined)
        }
      }
      setCameraActive(false)
    }
  }, [open, onClose, onDetected, regionId])

  async function scanImageFile(file: File) {
    setCameraError('')
    try {
      const helper = scannerRef.current ?? new Html5Qrcode(regionId)
      const decoded = await helper.scanFile(file, false)
      onDetected(decoded.trim())
      onClose()
    } catch {
      setCameraError('Could not decode a valid SMILECare QR code from the selected image.')
    }
  }

  return (
    <Modal open={open} title="Scan Resident QR Health ID" subtitle="Point camera at the resident's SMILECare QR Pass or upload a QR screenshot" onClose={onClose}>
      <div className="stack">
        <div
          id={regionId}
          style={{
            width: '100%',
            minHeight: cameraActive ? 260 : 48,
            borderRadius: 14,
            overflow: 'hidden',
            background: cameraActive ? '#1988C4' : '#EEF7FD',
            border: '1px solid var(--border-slate)',
          }}
        />

        {cameraActive && (
          <p className="muted small" style={{ textAlign: 'center' }}>
            <Camera size={14} style={{ verticalAlign: 'middle' }} /> Camera active — align QR code inside the frame
          </p>
        )}

        {cameraError && <div className="alert">{cameraError}</div>}

        <label className="upload" style={{ cursor: 'pointer' }}>
          <ImageUp size={20} />
          <span>
            <b>Scan from QR Image File</b>
            <small>Select a saved QR screenshot or photo (PNG/JPG)</small>
          </span>
          <input
            type="file"
            accept="image/*"
            onChange={(e) => {
              const f = e.target.files?.[0]
              if (f) scanImageFile(f)
            }}
          />
        </label>

        <form
          className="row"
          style={{ gap: 8 }}
          onSubmit={(e) => {
            e.preventDefault()
            if (!manualCode.trim()) return
            onDetected(manualCode.trim())
            onClose()
          }}
        >
          <input
            className="grow"
            value={manualCode}
            onChange={(e) => setManualCode(e.target.value)}
            placeholder="Or enter Health ID (e.g. SC-TAY-2026-018429)"
          />
          <button type="submit" className="btn btn-primary">
            <Search size={16} /> Lookup
          </button>
        </form>
      </div>
    </Modal>
  )
}

export function ScanTriggerButton({ onClick }: { onClick: () => void }) {
  return (
    <button type="button" className="btn btn-outline" onClick={onClick}>
      <QrCode size={18} /> Scan QR ID
    </button>
  )
}
