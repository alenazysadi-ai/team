import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, Check, Copy, Maximize2, RefreshCw, X } from 'lucide-react';
import { getWorkspaceAccessToken } from '../lib/firebase';

interface PublicDriveImageProps {
  driveFileId: string;
  imageRaw: string;
  postId: string;
  googleTokenTick?: number;
  compact?: boolean;
  showCopyButton?: boolean;
  onImageError?: (reason: string) => void;
  onImageSuccess?: () => void;
  onNeedPrivateAuth?: () => void;
}

/**
 * Converts an image Blob to a lossless PNG Blob at 100% original resolution
 * (naturalWidth × naturalHeight) so ClipboardItem writes succeed across browsers
 * without shrinking or degrading image quality.
 */
async function blobToLosslessOriginalPng(blob: Blob): Promise<Blob> {
  if (blob.type === 'image/png') {
    return blob;
  }
  const objectUrl = URL.createObjectURL(blob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Unable to decode original image for copying.'));
      el.src = objectUrl;
    });
    const width = img.naturalWidth || img.width;
    const height = img.naturalHeight || img.height;
    if (!width || !height) {
      throw new Error('Invalid image dimensions.');
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas context unavailable.');
    }
    ctx.drawImage(img, 0, 0, width, height);
    const pngBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob((b) => resolve(b), 'image/png')
    );
    if (!pngBlob) {
      throw new Error('Unable to encode PNG image.');
    }
    return pngBlob;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export const PublicDriveImage: React.FC<PublicDriveImageProps> = ({
  driveFileId,
  imageRaw,
  postId,
  googleTokenTick = 0,
  compact = false,
  showCopyButton = false,
  onImageError,
  onImageSuccess,
  onNeedPrivateAuth,
}) => {
  const [objectUrl, setObjectUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorText, setErrorText] = useState<string | null>(null);
  const [isPrivateError, setIsPrivateError] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [copyingImage, setCopyingImage] = useState(false);
  const [copiedImage, setCopiedImage] = useState(false);
  const [copyImageError, setCopyImageError] = useState<string | null>(null);
  const originalBlobRef = useRef<Blob | null>(null);
  const copyTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;

    const loadImage = async () => {
      setErrorText(null);
      setIsPrivateError(false);
      setObjectUrl(null);
      setCopiedImage(false);
      setCopyImageError(null);
      originalBlobRef.current = null;

      if (!imageRaw) {
        const msg = 'No image link was provided for this post in the Image column.';
        setErrorText(msg);
        onImageError?.(msg);
        return;
      }

      setLoading(true);
      try {
        const headers: Record<string, string> = {};
        const token = getWorkspaceAccessToken();
        if (token) {
          headers['X-Google-Access-Token'] = token;
        }

        let endpoint = '';
        if (driveFileId) {
          endpoint = `/api/drive/public-image/${encodeURIComponent(driveFileId)}`;
        } else if (imageRaw.startsWith('https://')) {
          endpoint = `/api/public-external-image?url=${encodeURIComponent(imageRaw)}`;
        } else {
          throw new Error('Invalid image link format in the Image column.');
        }

        const res = await fetch(endpoint, { headers });
        if (!res.ok) {
          const body = (await res.json().catch(() => ({}))) as { error?: string; code?: string };
          if (body.code === 'DRIVE_IMAGE_PRIVATE' && active) {
            setIsPrivateError(true);
          }
          throw new Error(body.error || `Unable to load image (HTTP ${res.status}).`);
        }

        const blob = await res.blob();
        if (!blob.type.startsWith('image/')) {
          throw new Error('The linked Drive file is not a valid image.');
        }

        createdUrl = URL.createObjectURL(blob);
        if (active) {
          originalBlobRef.current = blob;
          setObjectUrl(createdUrl);
          setLoading(false);
          onImageSuccess?.();
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Unable to retrieve image from Google Drive.';
        if (active) {
          setErrorText(msg);
          setLoading(false);
          onImageError?.(msg);
        }
      }
    };

    void loadImage();

    return () => {
      active = false;
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [driveFileId, imageRaw, retryTick, googleTokenTick]);

  const handleCopyImage = async () => {
    const blob = originalBlobRef.current;
    if (!blob || copyingImage) return;
    setCopyingImage(true);
    setCopyImageError(null);
    try {
      if (typeof navigator === 'undefined' || !navigator.clipboard?.write || typeof ClipboardItem === 'undefined') {
        throw new Error('Copy Image is not supported in this browser. Open Full Preview and right-click to copy.');
      }
      const pngBlob = await blobToLosslessOriginalPng(blob);
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      setCopiedImage(true);
      if (copyTimerRef.current) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => setCopiedImage(false), 2000);
    } catch (err) {
      setCopyImageError(
        err instanceof Error
          ? err.message
          : 'Unable to copy image. Click Full Preview and right-click → Copy Image.'
      );
    } finally {
      setCopyingImage(false);
    }
  };

  return (
    <div className="w-full space-y-2">
      {loading && (
        <div
          className={`w-full rounded-xl bg-slate-100 border border-slate-200 flex flex-col items-center justify-center gap-2 p-4 ${
            compact ? 'min-h-[160px]' : 'min-h-[300px] sm:min-h-[380px] p-6 gap-3'
          }`}
        >
          <div className="w-6 h-6 border-2 border-slate-300 border-t-blue-600 rounded-full animate-spin" />
          <p className="text-xs text-slate-600 text-center">Loading original image...</p>
        </div>
      )}

      {!loading && errorText && (
        <div
          className={`w-full rounded-xl bg-red-50/70 border border-red-200 flex flex-col items-center justify-center text-center ${
            compact ? 'min-h-[160px] p-4' : 'min-h-[260px] p-6 sm:p-8'
          }`}
        >
          <AlertCircle className={`${compact ? 'w-6 h-6 mb-1.5' : 'w-8 h-8 mb-2.5'} text-red-600`} />
          <p className={`${compact ? 'text-xs' : 'text-sm'} font-semibold text-red-900`}>
            Original Image Unavailable
          </p>
          <p className="text-xs text-red-800/90 max-w-md mt-1 leading-relaxed">
            {errorText}
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setRetryTick((t) => t + 1)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-red-900 bg-white border border-red-300 rounded-lg hover:bg-red-50 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Retry
            </button>
            {isPrivateError && onNeedPrivateAuth && (
              <button
                type="button"
                onClick={onNeedPrivateAuth}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 rounded-lg hover:bg-blue-700 transition-colors"
              >
                Authorize Private Drive Access
              </button>
            )}
          </div>
        </div>
      )}

      {!loading && !errorText && objectUrl && (
        <div className="space-y-2">
          <div
            className={`relative rounded-xl overflow-hidden border border-slate-200 bg-slate-50 flex items-center justify-center ${
              compact ? 'h-[170px] sm:h-[190px] p-1.5' : 'min-h-[280px] sm:min-h-[380px] p-2'
            }`}
          >
            <img
              src={objectUrl}
              alt={`Original post image for ${postId}`}
              referrerPolicy="no-referrer"
              onClick={() => setLightboxOpen(true)}
              className={`max-w-full object-contain rounded-lg cursor-zoom-in ${
                compact ? 'max-h-full' : 'max-h-[60vh]'
              }`}
            />
            {!compact && (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                className="absolute bottom-3 right-3 inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-slate-900/80 rounded-lg hover:bg-slate-900 transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5" />
                Full Preview
              </button>
            )}
            {compact && (
              <button
                type="button"
                onClick={() => setLightboxOpen(true)}
                aria-label="Full Preview"
                title="Full Preview"
                className="absolute bottom-2 right-2 p-1.5 text-white bg-slate-900/75 rounded-md hover:bg-slate-900 transition-colors"
              >
                <Maximize2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {showCopyButton && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => void handleCopyImage()}
                disabled={copyingImage}
                className="flex-1 h-9 px-3 inline-flex items-center justify-center gap-1.5 text-xs font-semibold text-slate-800 bg-slate-100 hover:bg-slate-200 border border-slate-200 rounded-lg transition-colors disabled:opacity-60 whitespace-nowrap"
              >
                {copiedImage ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-600" />
                    Copied!
                  </>
                ) : (
                  <>
                    <Copy className="w-3.5 h-3.5" />
                    {copyingImage ? 'Copying...' : 'Copy Image'}
                  </>
                )}
              </button>
            </div>
          )}

          {copyImageError && (
            <p className="text-[11px] text-amber-700 leading-snug">{copyImageError}</p>
          )}
        </div>
      )}

      {lightboxOpen && objectUrl && (
        <div
          onClick={() => setLightboxOpen(false)}
          className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-4"
        >
          <button
            type="button"
            onClick={() => setLightboxOpen(false)}
            aria-label="Close full preview"
            className="fixed top-4 right-4 p-2.5 rounded-lg bg-white/10 text-white hover:bg-white/20 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
          <img
            src={objectUrl}
            alt={`Original post image for ${postId}`}
            referrerPolicy="no-referrer"
            onClick={(e) => e.stopPropagation()}
            className="max-w-[94vw] max-h-[92vh] object-contain rounded-lg"
          />
        </div>
      )}
    </div>
  );
};
