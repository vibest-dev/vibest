import { useState } from "react"

export const SCANNED = { data: "" }

export function CameraView({ onBarcodeScanned }: { onBarcodeScanned?: (code: { readonly data: string }) => void }) {
  return <button aria-label="Camera" onClick={() => onBarcodeScanned?.({ data: SCANNED.data })} type="button" />
}

export const useCameraPermissions = () => {
  const [permission, setPermission] = useState<{ readonly granted: boolean; readonly canAskAgain: boolean } | null>(
    null,
  )

  const ask = async () => {
    const given = { granted: true, canAskAgain: true }

    setPermission(given)

    return given
  }

  return [permission, ask] as const
}
