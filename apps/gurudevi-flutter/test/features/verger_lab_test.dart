import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:gurudevi_flutter/features/verger_lab/verger_lab_screen.dart';
import 'package:verger_flutter/verger_flutter.dart';

void main() {
  testWidgets('senses nothing until asked, then shows what it heard', (tester) async {
    tester.view
      ..physicalSize = const Size(800, 2000)
      ..devicePixelRatio = 1;
    addTearDown(tester.view.reset);
    final container = ProviderContainer();
    addTearDown(container.dispose);
    await tester.pumpWidget(UncontrolledProviderScope(
      container: container,
      child: const MaterialApp(home: VergerLabScreen()),
    ));
    final sense = container.read(vergerSenseProvider);
    expect(sense.running, isFalse);
    expect(find.text('Copy recording (0 events)'), findsOneWidget);

    await tester.tap(find.text('Start measuring'));
    await tester.pump();
    expect(sense.running, isTrue);

    sense.add(const BatteryReading(levelPercent: 41, pluggedIn: false, temperatureC: null));
    await tester.pump();
    expect(find.text('41.00 %'), findsOneWidget);
    expect(find.text('Copy recording (1 events)'), findsOneWidget);

    await tester.tap(find.text('Stop measuring'));
    await tester.pump();
    expect(sense.running, isFalse);
    expect(find.text('Copy recording (1 events)'), findsOneWidget);
  });
}
