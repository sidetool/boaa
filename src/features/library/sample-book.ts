import { useRef, useState } from 'react';
import type { Novel, ParsedNovel } from '../../domain/types';

export interface SampleBookDeps {
  create(): Promise<ParsedNovel>;
  save(parsed: ParsedNovel): Promise<void>;
  getNovel(id: string): Promise<Novel | undefined>;
  /** Refreshes every view that lists books. */
  refresh(): Promise<unknown>;
  open(novel: Novel): Promise<unknown>;
  notify(message: string, tone: 'warning'): void;
}

/** Rejected only while the library still has no sample, so the button that started it can offer a retry. */
export class SampleBookError extends Error {
  constructor(readonly reason: unknown) {
    super('샘플 작품을 넣지 못했어요. 다시 눌러 주세요.');
    this.name = 'SampleBookError';
  }
}

/**
 * Adds the bundled sample once per request. A second tap joins the running request, and a retry after a
 * failed refresh reuses the sample already saved instead of storing another copy.
 */
export function createSampleBookAdder(deps: () => SampleBookDeps): () => Promise<void> {
  let running: Promise<void> | undefined;
  let savedId: string | undefined;
  const add = async () => {
    const current = deps();
    let book: Novel;
    try {
      const saved = savedId ? await current.getNovel(savedId) : undefined;
      if (saved && !saved.deletedAt) book = saved;
      else {
        const parsed = await current.create();
        await current.save(parsed);
        savedId = parsed.novel.id;
        book = parsed.novel;
      }
      await current.refresh();
    } catch (cause) {
      throw new SampleBookError(cause);
    }
    savedId = undefined;
    try {
      await current.open((await current.getNovel(book.id)) ?? book);
    } catch {
      current.notify('샘플 작품을 서재에 넣었지만 바로 열지 못했어요. 서재에서 열어 주세요.', 'warning');
    }
  };
  return () => {
    running ??= add().finally(() => {
      running = undefined;
    });
    return running;
  };
}

export function useSampleBookAdder(deps: SampleBookDeps): () => Promise<void> {
  const latest = useRef(deps);
  latest.current = deps;
  const [adder] = useState(() => createSampleBookAdder(() => latest.current));
  return adder;
}
