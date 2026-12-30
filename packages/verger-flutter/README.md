# verger_flutter

Verger's sensing for Flutter: frames, threads, memory, heat, battery and network. It measures and
records. It decides nothing and lowers no quality.

```dart
final sense = VergerSense();
await sense.start();
sense.latest<FrameReading>()?.state; // calm, neutral, stressed or quiet
await sense.stop();
jsonEncode(sense.recording()); // for `pnpm --filter @repo/verger-core compare`
```

Frames work on every platform. The rest is Android only and uses the Kotlin of
`packages/verger-android` itself, not a copy; see `android/build.gradle.kts`.

Test with `flutter analyze` and `flutter test` here; the tests read fixtures from `verger-core` and
`verger-android`, so run them inside the monorepo. `test/fixtures/recording.json` is shared with
`flutterRecording.test.ts` in `verger-core`: change both sides together.

Why it is built this way: `docs/engineering/runtime-performance/verger/everywhere.md`, "Flutter".
