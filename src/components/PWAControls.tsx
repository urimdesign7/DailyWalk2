import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { usePWAInstall } from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  useEffect(() => {
    if (!showIOSGuide) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') setShowIOSGuide(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showIOSGuide]);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className="btn pwa-install-btn"
        title="앱으로 설치하기"
        aria-label="앱으로 설치하기"
      >
        <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
          <polyline points="7 10 12 15 17 10" />
          <line x1="12" y1="15" x2="12" y2="3" />
        </svg>
        <span className="pwa-install-lbl">앱 설치</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="btn pwa-install-btn"
          title="홈 화면에 앱 추가"
          aria-label="홈 화면에 앱 추가"
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
            <polyline points="7 10 12 15 17 10" />
            <line x1="12" y1="15" x2="12" y2="3" />
          </svg>
          <span className="pwa-install-lbl">앱 설치</span>
        </button>

        {showIOSGuide &&
          createPortal(
            <div
              className="cal-modal-backdrop"
              role="dialog"
              aria-modal="true"
              aria-label="iPhone / iPad 앱 설치 안내"
              onClick={(ev) => {
                if (ev.target === ev.currentTarget) setShowIOSGuide(false);
              }}
            >
              <div className="cal-confirm-box pwa-ios-box">
                <h4>📱 iPhone / iPad에 앱 설치하기</h4>
                <p>
                  1. Safari 브라우저 하단(또는 상단)의 <strong>공유(□↑)</strong> 버튼을 누르세요.
                  <br />
                  2. 아래로 내려 <strong>홈 화면에 추가</strong>를 선택하면 앱처럼 실행할 수 있어요.
                </p>
                <div className="cal-confirm-acts">
                  <button
                    type="button"
                    className="btn primary"
                    onClick={() => setShowIOSGuide(false)}
                  >
                    확인
                  </button>
                </div>
              </div>
            </div>,
            document.body
          )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div className="pwa-offline-banner" role="status" aria-live="polite">
      <span className="pwa-offline-dot" aria-hidden="true" />
      <span>오프라인 상태 — 네트워크 연결 후 변경 내용이 저장돼요</span>
    </div>
  );
};

export const PWAControls: React.FC = () => {
  const [headerSlot, setHeaderSlot] = useState<HTMLElement | null>(null);
  const [isLocked, setIsLocked] = useState(
    () => typeof document !== 'undefined' && document.body.classList.contains('locked')
  );

  useEffect(() => {
    setHeaderSlot(document.getElementById('pwa-install-slot'));
    const obs = new MutationObserver(() => {
      setIsLocked(document.body.classList.contains('locked'));
    });
    obs.observe(document.body, { attributes: true, attributeFilter: ['class'] });
    return () => obs.disconnect();
  }, []);

  return (
    <>
      {headerSlot && createPortal(<PWAInstallButton />, headerSlot)}
      {isLocked && (
        <div className="pwa-cover-install">
          <PWAInstallButton />
        </div>
      )}
      <OfflineIndicator />
    </>
  );
};
