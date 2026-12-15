import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:dark_chess_app/main.dart';

void main() {
  testWidgets('shows the login screen without opening a server connection',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const DarkChessApp(enableServerConnection: false),
    );

    expect(find.text('ШАХМАТЫ ВТЕМНУЮ'), findsOneWidget);
    expect(find.text('Вход в аккаунт'), findsOneWidget);
    expect(find.byType(TextField), findsNWidgets(2));
    expect(find.text('Логин'), findsOneWidget);
    expect(find.text('Пароль'), findsOneWidget);
    expect(tester.widget<ElevatedButton>(
      find.widgetWithText(ElevatedButton, 'Войти'),
    ).onPressed, isNull);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('switches between login and registration modes',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const DarkChessApp(enableServerConnection: false),
    );

    await tester.tap(find.text('Нет аккаунта? Зарегистрироваться'));
    await tester.pump();

    expect(find.text('Создать аккаунт'), findsOneWidget);
    expect(find.text('Зарегистрироваться'), findsOneWidget);
    expect(find.text('Уже есть аккаунт? Войти'), findsOneWidget);

    await tester.tap(find.text('Уже есть аккаунт? Войти'));
    await tester.pump();

    expect(find.text('Вход в аккаунт'), findsOneWidget);
    expect(find.text('Войти'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
  testWidgets('shows the lobby and switches game table tabs',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
      ),
    );

    expect(find.text('Рейтинг игроков'), findsOneWidget);
    expect(find.text('ЗАЯВКИ НА ИГРУ'), findsOneWidget);
    expect(find.text('Мои'), findsOneWidget);
    expect(find.text('Все'), findsOneWidget);
    expect(find.text('Пока нет партий для отображения.'), findsOneWidget);

    await tester.tap(find.text('Все'));
    await tester.pump();

    expect(find.text('Пока нет партий для отображения.'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('renders the chessboard and navigates through move history',
      (WidgetTester tester) async {
    await tester.view.setPhysicalSize(const Size(1000, 1400));
    await tester.view.setDevicePixelRatio(1);
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
      ),
    );
    await tester.pump();

    expect(find.text('ИСТОРИЯ ПАРТИИ'), findsOneWidget);
    expect(find.text('0 / 1'), findsOneWidget);
    expect(find.text('R'), findsOneWidget);
    expect(find.byTooltip('Следующая позиция'), findsOneWidget);

    await tester.tap(find.byTooltip('Следующая позиция'));
    await tester.pump();

    expect(find.text('1 / 1'), findsOneWidget);
    expect(find.text('R'), findsNothing);

    await tester.tap(find.byTooltip('Предыдущая позиция'));
    await tester.pump();

    expect(find.text('0 / 1'), findsOneWidget);
    expect(find.text('R'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

}
