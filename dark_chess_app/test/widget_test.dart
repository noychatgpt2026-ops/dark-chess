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

}
