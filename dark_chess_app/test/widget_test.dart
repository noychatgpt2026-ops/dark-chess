import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'package:dark_chess_app/main.dart';

void main() {
  test('counts only unfinished games where it is the current player turn', () {
    expect(
      countGamesWhereYourTurn([
        {'gameId': 'a', 'yourTurn': true, 'completedAt': null, 'winner': null},
        {'gameId': 'b', 'yourTurn': false, 'completedAt': null, 'winner': null},
        {'gameId': 'c', 'yourTurn': true, 'completedAt': '2026-12-29T10:00:00Z', 'winner': null},
        {'gameId': 'd', 'yourTurn': true, 'completedAt': null, 'winner': 'white'},
        {'gameId': 'e', 'yourTurn': true, 'completedAt': null, 'winner': null},
      ]),
      2,
    );
    expect(countGamesWhereYourTurn([]), 0);
  });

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

  testWidgets('keeps terms acceptance and personal data consent independent',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const DarkChessApp(enableServerConnection: false),
    );

    await tester.tap(find.text('Нет аккаунта? Зарегистрироваться'));
    await tester.pump();

    final consentTiles = find.byType(CheckboxListTile);
    expect(consentTiles, findsNWidgets(2));
    expect(tester.widget<CheckboxListTile>(consentTiles.at(0)).value, isFalse);
    expect(tester.widget<CheckboxListTile>(consentTiles.at(1)).value, isFalse);

    await tester.tap(consentTiles.at(0));
    await tester.pump();
    expect(tester.widget<CheckboxListTile>(consentTiles.at(0)).value, isTrue);
    expect(tester.widget<CheckboxListTile>(consentTiles.at(1)).value, isFalse);

    await tester.tap(consentTiles.at(1));
    await tester.pump();
    expect(tester.widget<CheckboxListTile>(consentTiles.at(0)).value, isTrue);
    expect(tester.widget<CheckboxListTile>(consentTiles.at(1)).value, isTrue);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('shows separate consent controls when an existing account needs updated documents',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        testIncomingMessage: {
          'type': 'consent_required',
          'termsVersion': '1.0',
          'privacyPolicyVersion': '1.0',
          'personalDataConsentVersion': '1.0',
          'message': 'Для продолжения подтвердите актуальные документы.',
        },
      ),
    );
    await tester.pump();

    expect(find.text('Подтверждение документов'), findsOneWidget);
    expect(find.byType(CheckboxListTile), findsNWidgets(2));
    expect(find.text('Согласие на обработку ПД'), findsOneWidget);
    expect(find.text('Принять и продолжить'), findsOneWidget);
    expect(find.text('Нет аккаунта? Зарегистрироваться'), findsNothing);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('shows the simplified lobby and opens game history separately',
      (WidgetTester tester) async {
    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
      ),
    );

    expect(find.text('Рейтинг'), findsOneWidget);
    expect(find.text('Турниры'), findsOneWidget);
    expect(find.text('История игр'), findsOneWidget);

    await tester.tap(find.text('Турниры'));
    await tester.pump();
    expect(find.text('В разработке'), findsOneWidget);
    expect(find.text('ЗАЯВКИ НА ИГРУ'), findsOneWidget);
    expect(find.text('Активных партий пока нет.'), findsOneWidget);
    expect(find.byType(DataTable), findsNothing);
    expect(find.text('Мои'), findsNothing);
    expect(find.text('Все'), findsNothing);

    await tester.tap(find.text('История игр'));
    await tester.pump();

    expect(find.text('ИСТОРИЯ ИГР'), findsOneWidget);
    expect(find.text('Мои'), findsOneWidget);
    expect(find.text('Все'), findsOneWidget);
    expect(find.text('Пока нет партий для отображения.'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('renders the chessboard and navigates through move history',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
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

    // Заголовок истории удалён для экономии места; остаётся компактная строка управления.
    expect(find.text('ИСТОРИЯ ПАРТИИ'), findsNothing);
    expect(find.text('0 / 1'), findsOneWidget);
    expect(find.byTooltip('В начало'), findsOneWidget);
    expect(find.byTooltip('Предыдущая позиция'), findsOneWidget);
    expect(find.byTooltip('Следующая позиция'), findsOneWidget);
    expect(find.byTooltip('В конец'), findsOneWidget);
    final historyButtons = tester.widgetList<IconButton>(find.byType(IconButton)).where((button) =>
      button.tooltip == 'В начало' ||
      button.tooltip == 'Предыдущая позиция' ||
      button.tooltip == 'Следующая позиция' ||
      button.tooltip == 'В конец');
    expect(historyButtons, hasLength(4));
    for (final button in historyButtons) {
      expect(button.style?.shape?.resolve({}), isA<CircleBorder>());
      expect(button.style?.fixedSize?.resolve({}), const Size(42, 42));
    }
    // Завершённая партия просматривается без маркера активного повтора.
    expect(find.text('R'), findsNothing);
    expect(find.byTooltip('Следующая позиция'), findsOneWidget);

    await tester.tap(find.byTooltip('Следующая позиция'));
    await tester.pump();

    expect(find.text('1 / 1'), findsOneWidget);
    expect(find.text('R'), findsNothing);

    await tester.tap(find.byTooltip('Предыдущая позиция'));
    await tester.pump();

    expect(find.text('0 / 1'), findsOneWidget);
    expect(find.text('R'), findsNothing);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('keeps a completed game on screen, removes fog, and requests history',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final emptyBoard = List.generate(
      8,
      (_) => List<dynamic>.filled(8, null),
    );
    final foggedVisibility = List.generate(
      8,
      (_) => List<bool>.filled(8, false),
    );
    final sentMessages = <Map<String, dynamic>>[];

    await tester.pumpWidget(
      DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testHiddenSquare: true,
        testMessageHandler: sentMessages.add,
        testIncomingMessage: {
          'type': 'game_state',
          'gameId': 'widget-test-game',
          'color': 'white',
          'mode': 'blitz',
          'currentTurn': 'black',
          'winner': 'white',
          'isActive': false,
          'completedAt': '2026-12-26T10:00:00.000Z',
          'readOnly': true,
          'chatAllowed': false,
          'historyLength': 2,
          'board': emptyBoard,
          'visible': foggedVisibility,
          'clock': {
            'whiteTimeRemainingMs': 0,
            'blackTimeRemainingMs': 0,
            'currentTurn': 'black',
            'isRunning': false,
          },
        },
      ),
    );
    await tester.pump();

    expect(find.byKey(const ValueKey('board-square-3-3')), findsOneWidget);
    final revealedSquare = tester.widget<Container>(
      find.byKey(const ValueKey('board-square-3-3')),
    );
    expect(
      (revealedSquare.decoration as BoxDecoration).color,
      const Color(0xFFC1D9B4),
    );
    expect(find.byTooltip('В начало'), findsOneWidget);
    expect(find.byTooltip('Следующая позиция'), findsOneWidget);
    expect(
      sentMessages.any((message) => message['type'] == 'get_history'),
      isTrue,
    );
    expect(find.byTooltip('Назад к списку партий'), findsOneWidget);

    await tester.tap(find.byTooltip('Предыдущая позиция'));
    await tester.pump();
    final historicalSquare = tester.widget<Container>(
      find.byKey(const ValueKey('board-square-3-3')),
    );
    expect(
      (historicalSquare.decoration as BoxDecoration).color,
      const Color(0xFFC1D9B4),
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('renders hidden squares as plain black without markers',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testHiddenSquare: true,
      ),
    );
    await tester.pump();

    final hiddenSquare = find.byKey(const ValueKey('board-square-3-3'));
    expect(hiddenSquare, findsOneWidget);
    final squareContainer = tester.widget<Container>(hiddenSquare);
    final decoration = squareContainer.decoration as BoxDecoration;
    expect(decoration.color, Colors.black);
    expect(find.descendant(of: hiddenSquare, matching: find.byType(Icon)),
        findsNothing);
    expect(find.descendant(of: hiddenSquare, matching: find.text('4')),
        findsNothing);
    expect(find.descendant(of: hiddenSquare, matching: find.text('d')),
        findsNothing);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('shows the black king at the bottom for a black player',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testPlayerColor: 'black',
      ),
    );
    await tester.pump();

    final blackKingSquare = find.byKey(const ValueKey('board-square-0-4'));
    final whiteKingSquare = find.byKey(const ValueKey('board-square-7-4'));
    expect(blackKingSquare, findsOneWidget);
    expect(whiteKingSquare, findsOneWidget);
    expect(tester.getCenter(blackKingSquare).dy,
        greaterThan(tester.getCenter(whiteKingSquare).dy));

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });


  testWidgets('board taps select own pieces and ignore hidden squares',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testHiddenSquare: true,
      ),
    );
    await tester.pump();

    final hiddenSquare = find.byKey(const ValueKey('board-square-3-3'));
    await tester.tap(hiddenSquare);
    await tester.pump();

    final ownKingSquare = find.byKey(const ValueKey('board-square-7-4'));
    var ownKingContainer = tester.widget<Container>(ownKingSquare);
    var ownKingDecoration = ownKingContainer.decoration as BoxDecoration;
    expect(ownKingDecoration.border, isNull);

    await tester.tap(ownKingSquare);
    await tester.pump();

    ownKingContainer = tester.widget<Container>(ownKingSquare);
    ownKingDecoration = ownKingContainer.decoration as BoxDecoration;
    expect(ownKingDecoration.border, isNotNull);
    expect(ownKingDecoration.border, isA<Border>());

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });


  testWidgets('switches selection between own pieces', (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
      ),
    );
    await tester.pump();

    final king = find.byKey(const ValueKey('board-square-7-4'));
    final rook = find.byKey(const ValueKey('board-square-7-0'));

    await tester.tap(king);
    await tester.pump();
    expect((tester.widget<Container>(king).decoration as BoxDecoration).border,
        isNotNull);

    await tester.tap(rook);
    await tester.pump();
    expect((tester.widget<Container>(king).decoration as BoxDecoration).border,
        isNull);
    expect((tester.widget<Container>(rook).decoration as BoxDecoration).border,
        isNotNull);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('does not select an opponent piece', (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
      ),
    );
    await tester.pump();

    final opponentKing = find.byKey(const ValueKey('board-square-0-4'));
    final ownKing = find.byKey(const ValueKey('board-square-7-4'));

    await tester.tap(opponentKing);
    await tester.pump();

    expect((tester.widget<Container>(opponentKing).decoration as BoxDecoration)
        .border, isNull);
    expect((tester.widget<Container>(ownKing).decoration as BoxDecoration)
        .border, isNull);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('does not select pieces while reviewing move history',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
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

    final ownKing = find.byKey(const ValueKey('board-square-7-4'));
    await tester.tap(ownKing);
    await tester.pump();

    expect((tester.widget<Container>(ownKing).decoration as BoxDecoration)
        .border, isNull);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });


  testWidgets('cancels a planned move when the player taps another piece',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testPlannedPremove: true,
      ),
    );
    await tester.pump();

    expect(find.text('Отменить ход заранее'), findsNothing);

    final ownRook = find.byKey(const ValueKey('board-square-7-0'));
    await tester.tap(ownRook);
    await tester.pump();

    expect(find.text('Отменить ход заранее'), findsNothing);
    expect((tester.widget<Container>(ownRook).decoration as BoxDecoration)
        .border, isNotNull);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('cancels a planned move with the cancel button',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testPlannedPremove: true,
      ),
    );
    await tester.pump();

    // Отмена выполняется касанием доски, без отдельной кнопки.
    final destination = find.byKey(const ValueKey('board-square-6-3'));
    await tester.tap(destination);
    await tester.pump();

    expect(find.text('Отменить ход заранее'), findsNothing);

    final source = find.byKey(const ValueKey('board-square-7-4'));
    expect((tester.widget<Container>(source).decoration as BoxDecoration)
        .border, isNull);
    expect(
      find.descendant(
        of: destination,
        matching: find.byWidgetPredicate(
          (widget) =>
              widget is DecoratedBox &&
              widget.decoration is BoxDecoration &&
              (widget.decoration as BoxDecoration).border != null,
        ),
      ),
      findsNothing,
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });


  testWidgets('sends a premove request when selecting a destination during opponent turn',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final sentMessages = <Map<String, dynamic>>[];

    await tester.pumpWidget(
      DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testOpponentTurn: true,
        testMessageHandler: sentMessages.add,
      ),
    );
    await tester.pump();

    final ownKing = find.byKey(const ValueKey('board-square-7-4'));
    final destination = find.byKey(const ValueKey('board-square-6-4'));

    await tester.tap(ownKing);
    await tester.pump();
    await tester.tap(destination);
    await tester.pump();

    final premove = sentMessages.singleWhere(
      (message) => message['type'] == 'set_premove',
    );
    expect(premove['gameId'], 'widget-test-game');
    expect(premove['from'], {'row': 7, 'col': 4});
    expect(premove['to'], {'row': 6, 'col': 4});

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });


  testWidgets('highlights the planned premove destination without moving the piece',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testPlannedPremove: true,
      ),
    );
    await tester.pump();

    final destination = find.byKey(const ValueKey('board-square-6-4'));
    expect(destination, findsOneWidget);
    expect(
      find.descendant(of: destination, matching: find.text('♚')),
      findsNothing,
    );
    expect(
      find.descendant(
        of: destination,
        matching: find.byWidgetPredicate(
          (widget) =>
              widget is DecoratedBox &&
              widget.decoration is BoxDecoration &&
              (widget.decoration as BoxDecoration).border != null,
        ),
      ),
      findsOneWidget,
    );
    expect(find.text('Отменить ход заранее'), findsNothing);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });


  testWidgets('clears the planned move when the server reports it executed',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testPlannedPremove: true,
        testIncomingMessage: {
          'type': 'premove_executed',
          'gameId': 'widget-test-game',
        },
      ),
    );
    await tester.pump();

    expect(find.text('Отменить ход заранее'), findsNothing);
    expect(find.text('Запланированный ход выполнен.'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('clears the planned move when the server reports it cancelled',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testPlannedPremove: true,
        testIncomingMessage: {
          'type': 'premove_cancelled',
          'gameId': 'widget-test-game',
          'reason': 'Запланированный ход больше невозможен.',
        },
      ),
    );
    await tester.pump();

    expect(find.text('Отменить ход заранее'), findsNothing);
    expect(find.text('Запланированный ход больше невозможен.'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('allows resignation before game clocks start',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final emptyBoard = List.generate(
      8,
      (_) => List<dynamic>.filled(8, null),
    );
    final allVisible = List.generate(
      8,
      (_) => List<bool>.filled(8, true),
    );

    await tester.pumpWidget(
      DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testIncomingMessage: {
          'type': 'game_state',
          'gameId': 'widget-test-game',
          'color': 'white',
          'mode': 'blitz',
          'currentTurn': 'white',
          'winner': null,
          'isActive': false,
          'completedAt': null,
          'readOnly': false,
          'chatAllowed': true,
          'historyLength': 2,
          'board': emptyBoard,
          'visible': allVisible,
          'clock': {
            'whiteTimeRemainingMs': 300000,
            'blackTimeRemainingMs': 300000,
            'currentTurn': 'black',
            'isRunning': false,
          },
        },
      ),
    );
    await tester.pump();

    expect(find.text('Игровые часы начнут отсчёт после первого хода каждого игрока.'), findsOneWidget);
    expect(find.text('Сдаться'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('active game clock counts down',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1400);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final emptyBoard = List.generate(
      8,
      (_) => List<dynamic>.filled(8, null),
    );
    final allVisible = List.generate(
      8,
      (_) => List<bool>.filled(8, true),
    );
    var simulatedNow = DateTime.utc(2026, 1, 1);

    await tester.pumpWidget(
      DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testNow: () => simulatedNow,
        testIncomingMessage: {
          'type': 'game_state',
          'gameId': 'widget-test-game',
          'color': 'white',
          'mode': 'blitz',
          'currentTurn': 'white',
          'winner': null,
          'isActive': true,
          'completedAt': null,
          'readOnly': false,
          'chatAllowed': true,
          'historyLength': 2,
          'board': emptyBoard,
          'visible': allVisible,
          'clock': {
            'whiteTimeRemainingMs': 10000,
            'blackTimeRemainingMs': 300000,
            'currentTurn': 'white',
            'isRunning': true,
          },
        },
      ),
    );
    await tester.pump();

    expect(find.text('00:10'), findsOneWidget);
    expect(find.text('05:00'), findsOneWidget);

    simulatedNow = simulatedNow.add(const Duration(seconds: 2));
    await tester.pump(const Duration(seconds: 2));

    expect(find.text('00:08'), findsOneWidget);
    expect(find.text('05:00'), findsOneWidget);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });
  testWidgets('renders completed games in both tables and allows spectator selection',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1200, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final completedForMe = {
      'gameId': 'completed-game-1',
      'color': 'white',
      'createdAt': '2026-12-15T10:00:00.000Z',
      'whiteNickname': 'Алиса',
      'blackNickname': 'Борис',
      'mode': 'blitz',
      'result': '1–0',
      'winner': 'white',
      'winnerNickname': 'Алиса',
      'elapsedMs': 120000,
      'status': 'Завершена',
      'completedAt': '2026-12-15T10:02:00.000Z',
    };
    final completedForSpectator = {
      ...completedForMe,
      'color': null,
    };
    final sentMessages = <Map<String, dynamic>>[];

    await tester.pumpWidget(
      DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        testIncomingMessage: {
          'type': 'game_tables',
          'myGames': [completedForMe],
          'allGames': [completedForSpectator],
        },
        testMessageHandler: sentMessages.add,
      ),
    );
    await tester.pump();

    expect(find.byType(DataTable), findsNothing);
    expect(find.text('История игр'), findsOneWidget);
    expect(find.text('Рейтинг'), findsOneWidget);

    await tester.tap(find.text('История игр'));
    await tester.pump();

    var table = tester.widget<DataTable>(find.byType(DataTable));
    expect(table.columns.length, 7);
    expect(table.rows.length, 1);
    final myColorCell = table.rows.single.cells[0].child as Center;
    expect(myColorCell.child, isA<Container>());
    final myColorMarker = myColorCell.child as Container;
    final myColorDecoration = myColorMarker.decoration as BoxDecoration;
    expect(myColorDecoration.color, const Color(0xFF4F754F));
    expect(find.text('Борис'), findsOneWidget);
    expect(find.text('1–0'), findsOneWidget);
    expect(find.textContaining('2 мин'), findsOneWidget);

    await tester.tap(find.text('Все'));
    await tester.pump();

    table = tester.widget<DataTable>(find.byType(DataTable));
    expect(table.rows.length, 1);
    // В общей таблице первая колонка — дата, отдельной колонки цвета нет.
    final spectatorDateCell = table.rows.single.cells[0].child as Text;
    expect(spectatorDateCell.data, isNotEmpty);
    // Выбор партии выполняется нажатием на ячейку, без встроенного
    // чекбокса DataRow.
    expect(table.rows.single.onSelectChanged, isNull);
    expect(table.rows.single.cells.first.onTap, isNotNull);

    table.rows.single.cells.first.onTap!();
    await tester.pump();

    expect(
      sentMessages.any((message) =>
          message['type'] == 'select_game' &&
          message['gameId'] == 'completed-game-1'),
      isTrue,
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('shows only active games grouped by whose turn it is on the lobby',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1100, 1500);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        testIncomingMessage: {
          'type': 'game_tables',
          'myGames': [
            {
              'gameId': 'my-turn-game',
              'opponentNickname': 'Алиса',
              'yourTurn': true,
              'winner': null,
              'completedAt': null,
              'mode': 'blitz',
            },
            {
              'gameId': 'opponent-turn-game',
              'opponentNickname': 'Борис',
              'yourTurn': false,
              'winner': null,
              'completedAt': null,
              'mode': 'correspondence',
            },
            {
              'gameId': 'completed-game',
              'opponentNickname': 'Вера',
              'yourTurn': true,
              'winner': 'white',
              'completedAt': '2026-12-15T10:02:00.000Z',
              'mode': 'blitz',
            },
          ],
          'allGames': [],
        },
      ),
    );
    await tester.pump();

    expect(find.text('ВАШ ХОД'), findsOneWidget);
    expect(find.text('ХОД ПРОТИВНИКА'), findsOneWidget);
    expect(find.text('Алиса'), findsOneWidget);
    expect(find.text('Борис'), findsOneWidget);
    expect(find.text('Вера'), findsNothing);
    expect(find.byType(DataTable), findsNothing);
    expect(find.text('История игр'), findsOneWidget);

    final yourTurnHeading = tester.getTopLeft(find.text('ВАШ ХОД'));
    final opponentHeading = tester.getTopLeft(find.text('ХОД ПРОТИВНИКА'));
    expect(yourTurnHeading.dy, lessThan(opponentHeading.dy));

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('shows other games where it is my turn below the board',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(1000, 1600);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    final sentMessages = <Map<String, dynamic>>[];

    await tester.pumpWidget(
      DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testInteractiveBoard: true,
        testIncomingMessage: {
          'type': 'game_tables',
          'myGames': [
            {
              'gameId': 'other-game',
              'opponentNickname': 'Карл',
              'yourTurn': true,
              'color': 'white',
              'clock': {
                'whiteTimeRemainingMs': 300000,
                'blackTimeRemainingMs': 300000,
                'currentTurn': 'white',
                'isRunning': false,
              },
              'winner': null,
              'completedAt': null,
              'mode': 'blitz',
            },
          ],
          'allGames': [],
        },
        testMessageHandler: sentMessages.add,
      ),
    );
    await tester.pump();

    expect(find.text('ВАШ ХОД В ДРУГИХ ПАРТИЯХ'), findsOneWidget);
    expect(find.text('Карл'), findsOneWidget);
    // Вместо повторения статуса карточка показывает оставшееся время и режим.
    expect(find.text('Ваш ход'), findsNothing);
    expect(find.text('05:00'), findsOneWidget);
    expect(find.text('Блиц'), findsOneWidget);
    expect(find.byIcon(Icons.timer_outlined), findsOneWidget);

    await tester.tap(find.text('Карл'));
    await tester.pump();

    expect(
      sentMessages.any((message) =>
          message['type'] == 'select_game' &&
          message['gameId'] == 'other-game'),
      isTrue,
    );

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });


  testWidgets('keeps lobby and chat dialog within a narrow mobile viewport',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        enableServerConnection: false,
        initiallyAuthenticated: true,
      ),
    );
    await tester.pump();

    expect(tester.takeException(), isNull);

    await tester.tap(find.text('Общий чат'));
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 300));

    expect(find.text('Сообщений пока нет.'), findsOneWidget);
    expect(tester.takeException(), isNull);

    final closeChatButton = find.byTooltip('Закрыть чат');
    expect(closeChatButton, findsOneWidget);
    final closeIcon = find.descendant(
      of: closeChatButton,
      matching: find.byIcon(Icons.close),
    );
    expect(closeIcon, findsOneWidget);
    expect(tester.widget<Icon>(closeIcon).size, 32);

    await tester.tap(closeChatButton);
    await tester.pump(const Duration(milliseconds: 300));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

  testWidgets('keeps the chessboard within a narrow mobile viewport for both colors',
      (WidgetTester tester) async {
    tester.view.physicalSize = const Size(320, 640);
    tester.view.devicePixelRatio = 1;
    addTearDown(tester.view.resetPhysicalSize);
    addTearDown(tester.view.resetDevicePixelRatio);

    await tester.pumpWidget(
      const DarkChessApp(
        key: ValueKey('black-board-test'),
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testPlayerColor: 'black',
        testInteractiveBoard: true,
      ),
    );
    await tester.pump();

    final blackKing = find.byKey(const ValueKey('board-square-0-4'));
    final whiteKing = find.byKey(const ValueKey('board-square-7-4'));
    expect(blackKing, findsOneWidget);
    expect(whiteKing, findsOneWidget);

    final boardRect = tester.getRect(blackKing);
    expect(boardRect.left, greaterThanOrEqualTo(0));
    expect(boardRect.right, lessThanOrEqualTo(320));
    expect(tester.getCenter(blackKing).dy,
        greaterThan(tester.getCenter(whiteKing).dy));
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(
      const DarkChessApp(
        key: ValueKey('white-board-test'),
        enableServerConnection: false,
        initiallyAuthenticated: true,
        showTestGameBoard: true,
        testPlayerColor: 'white',
        testInteractiveBoard: true,
      ),
    );
    await tester.pump();

    expect(
      tester.getCenter(find.byKey(const ValueKey('board-square-7-4'))).dy,
      greaterThan(
        tester.getCenter(find.byKey(const ValueKey('board-square-0-4'))).dy,
      ),
    );
    expect(tester.takeException(), isNull);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
  });

}
