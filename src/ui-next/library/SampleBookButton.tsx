import { Sparkles } from 'lucide-react';
import { useId, useRef, useState } from 'react';
import './sample-book.css';

/**
 * Empty-library shortcut. Ignores taps while a sample is being added and keeps a failure next to the
 * button, which stays on screen for the retry.
 */
export function SampleBookButton({ add, icon }: { add(): void | Promise<void>; icon?: boolean }) {
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<string>();
  const pendingRef = useRef(false);
  const errorId = useId();
  const run = async () => {
    if (pendingRef.current) return;
    pendingRef.current = true;
    setPending(true);
    setFailed(undefined);
    try {
      await add();
    } catch (cause) {
      setFailed(
        cause instanceof Error && cause.message ? cause.message : '샘플 작품을 넣지 못했어요. 다시 눌러 주세요.',
      );
    } finally {
      pendingRef.current = false;
      setPending(false);
    }
  };
  return (
    <span className="un-sample-add">
      <button
        type="button"
        className="un-btn is-text"
        disabled={pending}
        aria-busy={pending || undefined}
        aria-describedby={failed ? errorId : undefined}
        onClick={() => void run()}
      >
        {icon && <Sparkles size={16} aria-hidden="true" />}
        {pending ? '샘플 작품 넣는 중…' : '샘플 작품 넣어 보기'}
      </button>
      {failed && (
        <span id={errorId} className="un-sample-add-error" role="alert">
          {failed}
        </span>
      )}
    </span>
  );
}
