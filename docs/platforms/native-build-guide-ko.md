# Android 빌드 가이드

이 저장소의 `src-tauri/`는 Tauri v2 기반 Android 앱을 빌드하는 데 사용합니다. 아래 절차는 개발·검증용입니다.

## 기본 도구

- Git
- Node.js 22
- Corepack과 pnpm 11.7
- Rust stable과 Cargo

```bash
corepack enable
pnpm install --frozen-lockfile
rustup update stable
```

실제 API key, service-account JSON, keystore와 signing password는 저장소에 넣지 마십시오. `.env.example`과
`secrets/vertex/.gitkeep`은 설정 위치만 설명하는 빈 경계입니다.

## Android 개발 환경

- JDK 21
- Android Studio 또는 command-line SDK
- Android SDK Platform 36과 Build Tools
- Android NDK side-by-side 설치본 (`28.2.13676358` 검증 기준)
- 테스트 기기 또는 Android emulator

환경 변수를 설정합니다.

```text
JAVA_HOME=<JDK 21 경로>
ANDROID_HOME=<Android SDK 경로>
ANDROID_SDK_ROOT=<Android SDK 경로>
NDK_HOME=<선택: 사용할 NDK 경로>
```

Rust 타깃을 설치합니다. 처음 받은 소스에서는 `tauri:android:init`으로 로컬 Cargo 경로가 담긴 Gradle 파일을
생성합니다. 기기마다 경로가 다르므로 생성한 파일을 Git에 추가하지 마세요.

```bash
rustup target add aarch64-linux-android x86_64-linux-android
pnpm tauri:android:init
```

빌드 전에는 다음 두 검사로 SDK·NDK와 Android 프로젝트 구성을 확인하고 ARM64용 Rust 코드를 검사합니다.
`strict`를 생략하면 일부 환경 요건이 빠져도 성공으로 종료될 수 있습니다.

```bash
pnpm check:mobile-readiness:strict
pnpm check:android-rust:strict
```

## 디버그 APK 만들기

ARM64 실기기용:

```bash
pnpm tauri:android:build:arm64-debug
```

x86_64 emulator용:

```bash
pnpm tauri:android:build:x86_64-debug
```

이 명령은 production 웹 asset, Rust Android library와 Gradle debug package를 함께 만듭니다. 표준 Tauri
개발 실행은 연결된 기기 또는 emulator가 준비된 상태에서 다음 명령을 사용할 수 있습니다.

```bash
pnpm tauri:android:dev
```

Gradle 출력, JNI library, generated web asset과 APK/AAB는 모두 Git에서 제외됩니다. 생성된 debug APK는
개발·검증 전용이며 배포용으로 서명되어 있지 않습니다.

## 현재 Android 제한

- 패키지 식별자는 `src-tauri/tauri.conf.json`의 `com.sidetool.boaa`입니다.
- signed release APK/AAB와 Play Store용 signing 구성은 아직 없습니다.
- emulator alpha는 확인했지만 물리 기기 파일 import, 장시간 background TTS, process death와 업데이트는
  release gate로 남아 있습니다.
- release signing을 추가할 때 keystore와 password는 GitHub Actions secret 또는 로컬 보안 저장소에서만
  주입해야 합니다.

## 검사 역할

| 명령                             | 확인 범위                                                    |
| -------------------------------- | ------------------------------------------------------------ |
| `pnpm check:web-server`          | 웹·서버 형식, 라이선스, 타입, 선별 테스트와 production build |
| `pnpm check:rust`                | Rust format, Clippy와 native unit test                       |
| `pnpm check:mobile-readiness`    | Android project와 adapter 구성의 정적 준비 상태              |
| `pnpm check:android-rust:strict` | `aarch64-linux-android` 대상 `cargo check`                    |

Docker Compose 서버만 운영하는 경우에는 JDK, Android SDK와 Rust가 필요하지 않습니다.
