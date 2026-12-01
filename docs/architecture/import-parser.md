# Import와 Parser

Status: current
Parser baseline: 2026-08-01; import lifecycle/hash update: 2026-10-25

PDF와 이미지 ZIP/CBZ를 포함한 전체 형식 매트릭스와 fixed-layout 경계는
[문서 형식과 고정 레이아웃 뷰어](document-formats-and-fixed-layout-viewer.md)를 따른다. 이 문서의 아래 내용은
TXT/Markdown parser를 중심으로 설명한다. EPUB은 `packages/epub-core`, PDF/이미지 archive는
`packages/fixed-document-core`가 담당한다.

## 위치

- `src/domain/parser.ts`
- `src/test/parser.test.ts`

## Import Flow

현재 browser import는 `BrowserImportService`가 `File`을 module Web Worker에 넘기고, worker가 전체 파일을 읽은 뒤 parser와 IndexedDB 저장을 실행한다.

```text
Import modal file selection
  -> chapter-split-preview-worker can read/parse the selected file without saving
  -> previewNovelChapterSplit(file.name, buffer, encoding, chapterSplitMode)
  -> UI shows detected encoding, chapter count, paragraph count, and first chapter titles

BrowserImportService
  -> import-worker receives File
  -> worker reads File in bounded chunks with reading progress/cancel checks
  -> parseNovelFileForImport(file.name, buffer, encoding, chapterSplitMode)
  -> decodeNovelTextWithEncoding()
  -> normalizeNovelText()
  -> splitChapters()
  -> import-ready chapter source
  -> worker saveParsedNovelImport() batch page write
  -> UI receives novel metadata
```

The parser and IndexedDB write now run in Web Workers for browser import flows. The preview worker reads the selected file and returns chapter split metadata without saving, so users can switch split modes before starting the real import. The import worker reads the `File` in bounded chunks, reports byte-level reading progress, and checks cancellation at chunk boundaries before parsing. IndexedDB save writes chapter/page data in page batches and reports persisted paragraph progress. Cancel requests are delivered to the worker, and imports cancelled during reading or page writes are rolled back so partial chapter/page rows do not remain in the local library; replacement imports restore the previous local content snapshot. This removes parser/storage work from the React UI path. Parsing is still a whole-file worker-buffered import, but the worker releases the raw input `ArrayBuffer` after hashing/decoding and before import-ready normalization/splitting, the import-ready path releases the decoded raw string after normalization, no longer hands storage a full `ParsedNovel.paragraphs` array, stores chapter body ranges instead of keeping every chapter body string, counts paragraphs from source ranges, and consumes long chapters as range-based paragraph iterables while page batches are written. Chapter heading collection scans lines from the normalized string instead of building a full `text.split('\n')` line array.

로컬 가져오기는 원본 파일을 IndexedDB에 함께 저장한다. 브라우저가 Blob을 지원하면 그대로 저장한다. 비영구 WebKit처럼 IndexedDB가 Blob/File만 거부하는 환경에서는 동일한 원본 바이트를 ArrayBuffer로 보관하며, 다시 내려받거나 백업할 때 MIME 형식을 복원한다. 저장 권한과 용량 오류는 가져오기 실패로 처리한다.

### 중복 검사와 가져오기 완료 상태

중복 검사는 SHA256의 tagged/bare 표기를 정규화한다. 같은 원본도 인코딩이나 화 분할을 다르게
적용하려면 사용자가 명시적으로 교체할 수 있고, 복사·건너뛰기도 유지한다. 준비 단계의 원본 hash는
정확히 같은 `File` 객체와 선택 수명 안에서만 재사용한다. 빈 서재에서는 중복 검사만을 위한 파일 읽기를
생략하며 실제 저장 단계의 바이트 검증은 유지한다. 서버 TXT parser는 조립한 원본의 검증된 hash를
재사용하고, EPUB은 내부 materialization의 중복 본문 hash만 줄인다. 변경 가능한 공개 EPUB 입력은
기존처럼 다시 계산한다.

일반 가져오기 batch는 import service의 정상 결과 또는 `ImportCommittedRefreshError`로 저장 완료를
집계한다. 서버 job의 `done`과 canonical book ID를 확인하면 최초 manifest 조회보다 먼저 완료 기록을
남긴다. 이후 조회·완료 callback 실패와 취소는 재업로드 실패로 집계하지 않는다. 정상 결과는 완전한
`Novel`을 유지하며 파싱 결과나 임시 객체로 저장본을 대신하지 않는다.

같은 세션에서 가져오기에 실패하면 시트를 닫아도 파일별 오류가 남는다. ‘다시 시도’는 보관한 파일로 작업을 이어가며, 제외한 파일과 저장이 확인된 파일은 다시 올리지 않는다. 서버에 저장했지만 목록 갱신이 실패한 경우에는 먼저 ‘목록 갱신 다시 시도’로 저장 결과를 확인한다.

서버 업로드 재개/완료 기록은 서버·계정 scope로 분리한다. 완료 기록은 미완료 업로드의 7일 만료와
별도로 보존하고, 앱 재시작 후에도 파일 없이 manifest만 다시 조회한다. 완료 기록을 지워도 서버에
저장된 책은 취소·삭제하지 않는다. 이전 공용 키는 인증된 upload 조회로 소유권을 확인한 뒤에만
이관한다. localStorage를 사용할 수 없으면 현재 실행의 메모리에서만 복구할 수 있다.
최초 완료 manifest 조회와 재시도는 기존 import 상태 요청과 같은 응답 제한·취소를 적용하며,
공통 JSON/Blob 전송의 timeout 정책은 바꾸지 않는다.

시리즈는 metadata가 없더라도 실제 저장된 book ID와 완료 회차를 유지하고, canonical 정보를
갱신하기 전에는 다음 append를 준비하지 않는다. 완료 기록이 남아 있으면 가져오기 화면에서 먼저
정보 갱신 또는 명시적 기록 삭제를 요청한다. 소스 다운로드는 pending 연결을 보존해 후속 정합화가
실제 revision/회차를 확인하게 하고, 폴더 동기화는 canonical ID와 입력 hash를 보존한다.
백업 복원과 회차 삭제의 오류 복구도 조회만 재시도하며 뒤늦게 바뀐 내용을 임의 삭제하지 않는다.
서버 `done`을 관측하기 전에 연결이 끊긴 경우까지 저장을 확정한다는 뜻은 아니다.

## Encoding

지원:

- `auto`
- `utf-8`
- `euc-kr`

`auto`는 먼저 fatal UTF-8 decode를 시도한다. 성공하면 UTF-8로 확정하고, 실패하면 EUC-KR decoder와 replacement character 수를 비교해 CP949/EUC-KR fallback을 선택한다. `parseNovelFile()`은 사용자가 `auto`를 골랐더라도 `Novel.sourceEncoding`에 실제 감지 결과인 `utf-8` 또는 `euc-kr`를 저장한다.

검증:

- UTF-8 fixture 자동 감지.
- CP949 byte fixture 자동 감지.
- CP949/EUC-KR 수동 선택.

한계:

- UTF-8과 CP949/EUC-KR 외의 legacy encoding은 지원하지 않는다.

## Normalization

`normalizeNovelText()` 처리:

- BOM 제거.
- CRLF/CR을 LF로 통일.
- tab을 space 2개로 변환.
- line trailing space 제거.
- 4개 이상 연속 newline을 3개로 압축.
- 전체 trim.

## Chapter Detection

Import UI exposes three chapter split modes for local imports and hosted server imports:

- `auto`: default conservative automatic split.
- `mixed`: accepts mixed weak heading styles when numbering continuity and body-length guards support it. Use this when a file changes producer/export format midway, for example `00001 ...` followed later by `002 - title`, or an explicit `제 1화`/`Chapter 1` sequence ends with a trailing compact form such as `2. title` or `[002]`.
- `single`: disables chapter splitting and stores the full file as one chapter named from the file title.

Local and hosted remote import can preview split results in the browser worker before saving. Hosted remote import sends the selected split mode to the server upload session and applies it during worker parsing.

strong heading:

- `제 12화`, `제 십이화`
- `1화`, `2장`, `001화`
- `[제 12화]`, `[1화]`, `【제1화】`
- `Chapter 4`, `Chap. 7`, `Chapter IV`, `[Chapter 004]`, `EP. 004`, `Episode #12`
- `#4 - 제목`
- `프롤로그`, `에필로그`, `외전`, `작가 후기`
- `<1화>`, `<프롤로그 : 제목>`
- `第1화`, `第十二章`, `[第十話]`, `１２화`
- `{제3화}`

weak heading:

- `00001 <-- 작품명 -->`
- `[1]`
- `[001] Title`
- `【001】`, `『002』`
- `{1}`
- `40_Title`
- `52 Lack of time`, `05 부제`
- `001 - 제목`
- `{001 - 제목}`, `(001 - 제목)`, `001: 제목`
- `- 001 - 제목`, `E01 제목`
- `1. 제목`
- `001`
- `Novel Title 1화`

weak heading은 단독으로 인정하지 않는다. blank-line isolation, 증가하는 숫자 sequence, 2개 이상 run, 각 heading 뒤 최소 본문 길이 조건을 만족해야 한다. `52 Lack of time`처럼 구분자 없이 숫자와 부제로 구성된 줄도 `number_title` weak family이며, 인접한 숫자-only/제목형 sequence가 anchor가 될 때만 채택한다. 다만 `001 - title`, `[001] Title`, `1. title`처럼 제목 신호가 있는 weak heading은 본문이 바로 다음 줄에서 시작해도 후보로 인정한다. `[001]`, `001`처럼 제목이 없는 숫자-only 계열은 오탐을 줄이기 위해 heading 뒤 blank line을 계속 요구한다.

`auto` mode accepts low-risk weak family changes when the numeric run and body-length guards prove a producer/export style switch. It can also accept a later high-risk producer switch when an already accepted chapter number anchors the run, at least two new weak headings continue the sequence across different families, and one of those headings carries a title signal. This covers cases like `Chapter 1` followed by `[002]` and `3. Title` without treating a document that starts with only `[1]`/`001` style lines as chapters.

`mixed` mode keeps the same false-positive guards, but can accept weak candidates across different weak families when they form a numeric run. It can also accept a single lower-risk weak candidate when it is anchored by adjacent accepted chapter numbers. For files that clearly started with accepted chapter numbers, `mixed` also accepts one trailing high-risk weak marker when it continues the previous chapter number and has enough body text, covering final-section producer/export switches such as `제 1화` followed by `2. title` or `Chapter 1` followed by `[002]`.

## False Positive Guard

방어 대상:

- `[시스템 알림: ...]`
- `[1] 각주 내용입니다.`
- `1. 아이템을 확인한다`
- `나는 3회 연속 실패했다`
- `<시스템 알림(1)>`
- 날짜/로그처럼 보이는 줄
- 제목처럼 보이지만 명시적 화 표식이 없는 줄
- 숫자와 콜론으로 시작하지만 본문 선택지/목록처럼 보이는 짧은 줄

## Fallback

accepted heading이 없으면 파일명에서 가져온 novel title을 chapter title로 삼아 1개 chapter로 둔다. 이는 "제목만 딸랑 있는 경우 억지로 화를 만들지 않는다"는 제품 원칙이다.

## Paragraph Split

- blank-line block이 3개 이상이면 blank-line 기준으로 paragraph를 나눈다.
- 그렇지 않으면 non-empty single line 기준으로 나눈다.
- paragraph는 chapter 안의 start/end offset과 text hash를 가진다.

## Speaker attribution source preflight

AI 화자 분석은 parser 결과를 다시 분할하거나 원문을 수정하지 않는다. 현재 active content revision과 승인된
수동 화 구조에서 `SpeakerSourceManifestV1`을 만들고 normalized source hash, chapter ID/index/range/body hash,
empty chapter와 optional expected chapter count를 먼저 검사한다. 예를 들어 expected 90과 accepted 73이 다르면
silent success가 아니라 `review_required`다. 해소는 기존 수동 화 split/merge/range-reparse를 사용한다.

Manifest가 유효하면 paragraph source anchor에서 deterministic scene/span/dialogue-burst inventory를 만든다.
offset은 JavaScript UTF-16 code unit이다. 균형 잡힌 단일/복수 quote와 앞뒤 narration은 확정된 offset대로
분리하고, nested/unbalanced quote만 삭제하거나 추측하지 않은 `boundaryReview` span으로 남긴다. 한 문단의
복수 dialogue는 경계 검토가 아니라 후속 화자 resolver 대상으로 보낸다. 장별 derived inventory는
parser/content revision 및 detector version과 별도 fingerprint를 가지므로 parser, detector나 수동 구조가
바뀌면 폐기 후 재생성한다.

## Known Limitations

- Import-ready storage no longer builds a complete `ParsedNovel.paragraphs`, chapter body string, or `ParagraphPage[]` before page-batch writes, but parsing still needs the complete normalized text string.

- parser는 streaming parser가 아니다.
- offset은 original file byte offset이 아니다.
- 파일 읽기는 bounded chunk progress/cancel을 제공하지만, 매우 큰 파일에서 전체 decode/normalize/split 비용은 worker에 격리된 whole-file buffer 위에서 실행된다.
- storage write는 batch transaction으로 나뉘며 신규 import-ready path는 full `ParsedNovel.paragraphs`나 complete `ParagraphPage[]`를 먼저 만들지 않는다. 구형 compatibility parser/API는 아직 남아 있다.
- cancel cleanup은 batch 저장 경계에서 동작하므로 이미 실행 중인 synchronous parse 자체를 중간에 끊는 streaming parser는 아직 아니다.
- chapter heading heuristic은 계속 fixture 기반으로 보강해야 한다.
