import 'dart:async';
import 'dart:convert';
import 'package:flutter/foundation.dart' show kIsWeb, defaultTargetPlatform, TargetPlatform, debugPrint;
import 'package:flutter/services.dart' show rootBundle, MethodChannel, PlatformException;
import 'ads/ad_service.dart';
import 'package:image_picker/image_picker.dart';

import 'package:material_ui/material_ui.dart';
import 'package:flutter_secure_storage/flutter_secure_storage.dart';
import 'package:web_socket_channel/web_socket_channel.dart';
import 'package:flutter_rustore_push/flutter_rustore_push.dart';

const int appVersion = 2612262115;

String formatVersion(int version) {
  final digits = version.toString().padLeft(10, '0');
  return '${digits.substring(0, 6)}_${digits.substring(6)}';
}

void main() {
  runApp(const DarkChessApp());
}

int countGamesWhereYourTurn(Iterable<Map<String, dynamic>> games) {
  return games.where((game) =>
    game['completedAt'] == null &&
    game['winner'] == null &&
    game['yourTurn'] == true
  ).length;
}


class DarkChessApp extends StatelessWidget {
  const DarkChessApp({
    super.key,
    this.enableServerConnection = true,
    this.initiallyAuthenticated = false,
    this.showTestGameBoard = false,
    this.testPlayerColor = 'white',
    this.testHiddenSquare = false,
    this.testInteractiveBoard = false,
    this.testPlannedPremove = false,
    this.testOpponentTurn = false,
    this.testMessageHandler,
    this.testIncomingMessage,
    this.testNow,
  });

  final bool enableServerConnection;
  final bool initiallyAuthenticated;
  final bool showTestGameBoard;
  final String testPlayerColor;
  final bool testHiddenSquare;
  final bool testInteractiveBoard;
  final bool testPlannedPremove;
  final bool testOpponentTurn;
  final void Function(Map<String, dynamic>)? testMessageHandler;
  final Map<String, dynamic>? testIncomingMessage;
  final DateTime Function()? testNow;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      debugShowCheckedModeBanner: false,
      title: 'Шахматы втемную',
      theme: ThemeData.dark().copyWith(
        scaffoldBackgroundColor: const Color(0xFF10151D),
        colorScheme: const ColorScheme.dark(
          primary: Color(0xFF55C6A9),
          secondary: Color(0xFF55C6A9),
        ),
      ),
      home: ChessHomePage(
        enableServerConnection: enableServerConnection,
        initiallyAuthenticated: initiallyAuthenticated,
        showTestGameBoard: showTestGameBoard,
        testPlayerColor: testPlayerColor,
        testHiddenSquare: testHiddenSquare,
        testInteractiveBoard: testInteractiveBoard,
        testPlannedPremove: testPlannedPremove,
        testOpponentTurn: testOpponentTurn,
        testMessageHandler: testMessageHandler,
        testIncomingMessage: testIncomingMessage,
        testNow: testNow,
      ),
    );
  }
}

class ChessHomePage extends StatefulWidget {
  const ChessHomePage({
    super.key,
    this.enableServerConnection = true,
    this.initiallyAuthenticated = false,
    this.showTestGameBoard = false,
    this.testPlayerColor = 'white',
    this.testHiddenSquare = false,
    this.testInteractiveBoard = false,
    this.testPlannedPremove = false,
    this.testOpponentTurn = false,
    this.testMessageHandler,
    this.testIncomingMessage,
    this.testNow,
  });

  final bool enableServerConnection;
  final bool initiallyAuthenticated;
  final bool showTestGameBoard;
  final String testPlayerColor;
  final bool testHiddenSquare;
  final bool testInteractiveBoard;
  final bool testPlannedPremove;
  final bool testOpponentTurn;
  final void Function(Map<String, dynamic>)? testMessageHandler;
  final Map<String, dynamic>? testIncomingMessage;
  final DateTime Function()? testNow;

  @override
  State<ChessHomePage> createState() => _ChessHomePageState();
}

class _ChessHomePageState extends State<ChessHomePage>
    with SingleTickerProviderStateMixin {
  static const Set<String> boardRefreshingMessageTypes = {
    'game_state',
    'game_discarded',
    'premove_set',
    'premove_cancelled',
    'premove_executed',
    'possible_moves',
    'my_games',
  };

  // Override for production builds with --dart-define=SERVER_WS_URL=wss://... .
  static const String serverAddress = String.fromEnvironment(
    'SERVER_WS_URL',
    defaultValue: 'ws://localhost:3000',
  );

  static const FlutterSecureStorage secureStorage = FlutterSecureStorage();
  static const MethodChannel _appBadgeChannel =
      MethodChannel('com.darkchess.app/icon_badge');
  int _lastPublishedBadgeCount = -1;
  int _badgeSyncGeneration = 0;
  bool _badgePermissionRequested = false;
  String? _pushToken;
  String? _pendingPushGameId;

  Future<void> _syncAppIconBadge() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;

    final count = countGamesWhereYourTurn(myGames);
    final generation = ++_badgeSyncGeneration;
    if (count == _lastPublishedBadgeCount) return;

    try {
      if (count > 0 && !_badgePermissionRequested) {
        _badgePermissionRequested = true;
        final granted = await _appBadgeChannel.invokeMethod<bool>('requestPermission');
        if (generation != _badgeSyncGeneration || granted != true) return;
      }

      if (generation != _badgeSyncGeneration) return;
      final updated = await _appBadgeChannel.invokeMethod<bool>(
        'setCount',
        {'count': count},
      );
      if (generation == _badgeSyncGeneration && updated == true) {
        _lastPublishedBadgeCount = count;
      }
    } on PlatformException catch (error) {
      debugPrint('Не удалось обновить счётчик партий на иконке: ${error.message}');
    } catch (error) {
      debugPrint('Ошибка обновления счётчика партий на иконке: $error');
    }
  }
  void _initializePushNotifications() {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;

    try {
      RustorePushClient.attachCallbacks(
        onNewToken: (value) {
          _pushToken = value;
          _registerPushTokenIfReady();
        },
        onMessageOpenedApp: (value) {
          _handlePushOpened(value);
        },
        onError: (value) {
          debugPrint('Ошибка RuStore Push SDK: $value');
        },
      );

      RustorePushClient.getInitialMessage().then((value) {
        if (value != null) _handlePushOpened(value);
      }, onError: (Object error) {
        debugPrint('Не удалось прочитать начальное push-сообщение: $error');
      });
    } catch (error) {
      debugPrint('Не удалось инициализировать RuStore Push SDK: $error');
    }
  }

  Future<void> _refreshPushToken() async {
    if (kIsWeb || defaultTargetPlatform != TargetPlatform.android) return;
    try {
      final available = await RustorePushClient.available();
      if (!available) {
        debugPrint('RuStore Push недоступен: на устройстве нет активного приложения-дистрибьютора.');
        return;
      }
      final token = await RustorePushClient.getToken();
      _pushToken = token;
      _registerPushTokenIfReady();
    } catch (error) {
      debugPrint('Push-токен пока недоступен: $error');
    }
  }

  void _registerPushTokenIfReady() {
    final token = _pushToken;
    if (!isAuthenticated || !currentUserNotificationsEnabled || token == null || token.isEmpty || channel == null) {
      return;
    }
    sendMessage({
      'type': 'register_push_token',
      'token': token,
    });
  }

  void _handlePushOpened(dynamic message) {
    final data = message.data;
    if (data is! Map) return;
    final gameId = data['gameId']?.toString();
    if (gameId == null || gameId.isEmpty) return;

    _pendingPushGameId = gameId;
    if (isAuthenticated) {
      _pendingPushGameId = null;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted && isAuthenticated) selectGame(gameId);
      });
    }
  }

  // Рекламный адаптер выбирается по платформе: Yandex Games для Web,
  // безопасная пустая реализация для остальных платформ.
  final AdService adService = createAdService();
  final Set<String> interstitialShownGameIds = {};
  bool? lastLobbyBannerVisibility;
  bool? lastGameplayVisibility;

  DateTime get currentTime => widget.testNow?.call() ?? DateTime.now();

  WebSocketChannel? channel;
  StreamSubscription? subscription;
  Timer? reconnectTimer;
  int reconnectAttempts = 0;
  bool isDisposing = false;  
  bool movePending = false;
  String? pendingMoveGameId;
  bool promotionPending = false;
  Map<String, dynamic>? plannedPremove;
  Map<String, dynamic>? moveAnimation;
  int moveAnimationSequence = 0;

  final TextEditingController loginController = TextEditingController();
  final TextEditingController passwordController = TextEditingController();

  bool isAuthenticated = false;
  bool authReady = false;
  bool isRegisterMode = false;
  bool authSubmitting = false;
  bool authAttempted = false;
  bool registrationTermsAccepted = false;
  bool registrationPersonalDataConsentAccepted = false;
  bool isConsentUpdateRequired = false;
  String currentTermsVersion = '1.0';
  String currentPrivacyPolicyVersion = '1.0';
  String currentPersonalDataConsentVersion = '1.0';

  String connectionStatus = 'Подключение к серверу...';
  int? serverVersion;
  String? playerColor;
  String? currentGameWhiteNickname;
  String? currentGameBlackNickname;
  String? currentGameWhiteUserId;
  String? currentGameBlackUserId;
  String? currentGameWhiteAvatar;
  String? currentGameBlackAvatar;
  String currentTurn = 'white';
  String? winner;
  bool gameCompleted = false;
  bool gameIsActive = false;
  bool currentGameReadOnly = false;
  bool currentGameChatAllowed = false;
  bool rematchDialogOpen = false;
  final List<Map<String, dynamic>> pendingRematchOffers = [];
  String? completionReason;
  String? drawOfferBy;
  String? opponentConnectionStatus;
  String errorMessage = '';
  String sessionStatus = 'Состояние сохранённой сессии ещё не проверено';

  // Список партий пользователя, полученный от сервера.
  List<Map<String, dynamic>> myGames = [];
  List<Map<String, dynamic>> allGames = [];
  int activeGameCount = 0;
  String gamesTableTab = 'my';

  // ID партии, которую пользователь сейчас просматривает.
  String? currentGameId;
  String? currentGameMode;

  // Переписка текущей партии.
  final TextEditingController gameChatController = TextEditingController();
  final ScrollController gameChatScrollController = ScrollController();
  List<Map<String, dynamic>> gameChatMessages = [];
  int gameChatUnreadCount = 0;
  final Map<String, int> gameChatUnreadByGame = {};
  bool gameChatDialogOpen = false;
  StateSetter? gameChatDialogSetState;

  // Общий чат для всех авторизованных пользователей.
  final TextEditingController globalChatController = TextEditingController();
  final ScrollController globalChatScrollController = ScrollController();
  List<Map<String, dynamic>> globalChatMessages = [];
  List<Map<String, dynamic>> globalChatPlayers = [];
  int globalChatUnreadCount = 0;
  bool globalChatDialogOpen = false;
  StateSetter? globalChatDialogSetState;

  // Публичные профили и список онлайн-игроков.
  List<Map<String, dynamic>> onlinePlayers = [];
  List<Map<String, dynamic>> leaderboardPlayers = [];
  bool isLoadingLeaderboard = false;
  bool showLeaderboardPage = false;
  bool showHistoryPage = false;
  String leaderboardMode = 'blitz';
  bool leaderboardOnlyOnline = false;
  final TextEditingController leaderboardSearchController = TextEditingController();
  List<Map<String, dynamic>> invitations = [];
  List<Map<String, dynamic>> publicRequests = [];
  List<Map<String, dynamic>> myPublicRequests = [];
  String? currentUserId;
  String? currentUserNickname;
  String? currentUserAvatar;
  bool currentUserNotificationsEnabled = false;
  bool openProfileAfterResponse = false;
  Map<String, dynamic>? publicProfile;
  String? publicProfileUserId;
  bool isLoadingOnlinePlayers = false;
  bool isLoadingPublicProfile = false;
  StateSetter? onlinePlayersDialogSetState;
  Timer? onlinePlayersRefreshTimer;

  int historyLength = 0;

  // Часы партии: сервер остаётся источником истины, клиент только отображает.
  int whiteTimeRemainingMs = 0;
  int blackTimeRemainingMs = 0;
  bool clockIsRunning = false;
  bool clockDataReceived = false;
  String clockTurn = 'white';
  DateTime? clockReceivedAt;
  Timer? clockRefreshTimer;
  Timer? activeGamesClockTimer;
  Duration? clockRefreshInterval;
  Timer? countdownUiTimer;
  final ValueNotifier<int> requestUiTick = ValueNotifier<int>(0);
  final ValueNotifier<int> clockUiTick = ValueNotifier<int>(0);
  int lastHistoryRequestLength = -1;
  String? lastHistoryGameId;

  List<List<dynamic>> liveBoard = List.generate(
    8,
    (_) => List<dynamic>.filled(8, null),
  );

  List<List<bool>> liveVisible = List.generate(
    8,
    (_) => List<bool>.filled(8, false),
  );

  List<List<dynamic>> board = List.generate(
    8,
    (_) => List<dynamic>.filled(8, null),
  );

  List<List<bool>> visible = List.generate(
    8,
    (_) => List<bool>.filled(8, false),
  );

  // Стабильные виджеты клеток не пересоздаются при обычном setState страницы.
  final List<ValueNotifier<int>> boardCellRevisions =
      List.generate(64, (_) => ValueNotifier<int>(0));

  late final List<Widget> boardCellWidgets = List.generate(64, (index) {
    return ValueListenableBuilder<int>(
      valueListenable: boardCellRevisions[index],
      builder: (context, revision, child) {
        final displayRow = index ~/ 8;
        final displayCol = index % 8;
        final row = playerColor == 'black' ? 7 - displayRow : displayRow;
        final col = playerColor == 'black' ? 7 - displayCol : displayCol;
        return buildSquare(row, col);
      },
    );
  });

  late final Widget boardGrid = GridView.builder(
    physics: const NeverScrollableScrollPhysics(),
    padding: EdgeInsets.zero,
    itemCount: 64,
    gridDelegate: const SliverGridDelegateWithFixedCrossAxisCount(
      crossAxisCount: 8,
    ),
    itemBuilder: (context, index) => boardCellWidgets[index],
  );

  int? boardPremoveFromRow;
  int? boardPremoveFromCol;
  int? boardPremoveToRow;
  int? boardPremoveToCol;
  int? boardAnimationToRow;
  int? boardAnimationToCol;

  String shownTurn = 'white';
  String? shownWinner;

  List<Map<String, dynamic>> historyEntries = [];
  int selectedPly = 0;
  bool isReviewing = false;

  int? selectedRow;
  int? selectedCol;
  Set<String> highlightedSquares = {};
  Set<String> castlingMoves = {};
  Map<String, Set<String>> possibleMovesBySquare = {};

  late final AnimationController moveHintController;

  // Отображение шахматных фигур. Пешка рисуется плоским векторным
  // силуэтом, чтобы не зависеть от системного Unicode-шрифта.
  Widget buildPieceImage(
    String color,
    String type, {
    double? size,
  }) {
    const pieceTypes = <String>{
      'king',
      'queen',
      'rook',
      'bishop',
      'knight',
      'pawn',
    };

    final pieceSize = size ?? 100;
    final safeType = pieceTypes.contains(type) ? type : 'pawn';
    // Имена PNG соответствуют типам фигур.
    final assetType = safeType == 'queen' ? 'qween' : safeType;
    final assetPath = 'assets/chess_pieces/${color == 'white' ? 'white' : 'black'}_$assetType.png';

    // Все 12 PNG имеют одинаковый прозрачный холст 256×256.
    // Box + Center + contain сохраняют единый масштаб и точный геометрический центр.
    return SizedBox.square(
      dimension: pieceSize,
      child: Center(
        child: Image.asset(
          assetPath,
          width: pieceSize,
          height: pieceSize,
          fit: BoxFit.contain,
          alignment: Alignment.center,
          filterQuality: FilterQuality.high,
          errorBuilder: (context, error, stackTrace) => const SizedBox.shrink(),
        ),
      ),
    );
  }

  int get latestPly {
    if (historyEntries.isNotEmpty) {
      return historyEntries.length - 1;
    }
    return historyLength > 0 ? historyLength - 1 : 0;
  }

  bool get hasSelectedGame => currentGameId != null;

  List<Map<String, dynamic>> get activeMyGames => myGames.where((game) {
        return game['winner'] == null && game['completedAt'] == null;
      }).toList();

  List<Map<String, dynamic>> get gamesWhereMyTurn =>
      activeMyGames.where((game) =>
          game['gameId'] != currentGameId && game['yourTurn'] == true).toList();

  List<Map<String, dynamic>> get gamesWhereOpponentTurn =>
      activeMyGames.where((game) =>
          game['gameId'] != currentGameId && game['yourTurn'] != true).toList();

  @override
  void initState() {
    super.initState();
    // Часы в карточках всех активных партий обновляются независимо
    // от того, какая партия сейчас открыта на доске.
    activeGamesClockTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && myGames.isNotEmpty) {
        clockUiTick.value++;
      }
    });
    unawaited(initializeAdsSafely());
    _initializePushNotifications();
    isAuthenticated = widget.initiallyAuthenticated;
    authReady = widget.initiallyAuthenticated;

    if (widget.showTestGameBoard) {
      final firstBoard = List.generate(
        8,
        (_) => List<dynamic>.filled(8, null),
      );
      firstBoard[7][4] = {'type': 'king', 'color': 'white'};
      firstBoard[7][0] = {'type': 'rook', 'color': 'white'};
      firstBoard[0][4] = {'type': 'king', 'color': 'black'};
      firstBoard[0][0] = {'type': 'rook', 'color': 'black'};

      final secondBoard = List.generate(
        8,
        (row) => List<dynamic>.from(firstBoard[row]),
      );
      secondBoard[0][3] = secondBoard[0][4];
      secondBoard[0][4] = null;

      final allVisible = List.generate(
        8,
        (_) => List<bool>.filled(8, true),
      );
      if (widget.testHiddenSquare) allVisible[3][3] = false;

      historyEntries = [
        {
          'board': firstBoard,
          'visible': allVisible,
          'currentTurn': 'white',
          'winner': null,
        },
        {
          'board': secondBoard,
          'visible': allVisible,
          'currentTurn': 'black',
          'winner': null,
        },
      ];
      liveBoard = copyBoard(secondBoard);
      liveVisible = copyVisibility(allVisible);
      board = copyBoard(firstBoard);
      visible = copyVisibility(allVisible);
      currentGameId = 'widget-test-game';
      currentGameMode = 'blitz';
      currentGameReadOnly = !widget.testInteractiveBoard;
      currentGameChatAllowed = false;
      playerColor = widget.testPlayerColor;
      currentTurn = widget.testPlannedPremove || widget.testOpponentTurn
          ? 'black'
          : widget.testInteractiveBoard ? 'white' : 'black';
      if (widget.testPlannedPremove) {
        plannedPremove = {
          'from': {'row': 7, 'col': 4},
          'to': {'row': 6, 'col': 4},
          'piece': {'type': 'king', 'color': 'white'},
        };
        possibleMovesBySquare['7,4'] = {'6,4', '6,3', '6,5', '7,3', '7,5'};
      }
      shownTurn = 'white';
      gameCompleted = !widget.testInteractiveBoard;
      gameIsActive = false;
      selectedPly = 0;
      isReviewing = !widget.testInteractiveBoard;
      historyLength = historyEntries.length;
    }

    refreshBoardCells();

    moveHintController = AnimationController(
      vsync: this,
      duration: const Duration(milliseconds: 850),
    );

    if (widget.enableServerConnection) {
      connectToServer();
    }

    final initialMessage = widget.testIncomingMessage;
    if (initialMessage != null) {
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) handleMessage(jsonEncode(initialMessage));
      });
    }
  }

  Future<void> initializeAdsSafely() async {
    try {
      await adService.initialize();
      if (mounted) {
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted) return;
          unawaited(adService.markReady().catchError((_) {}));
          setState(() {});
        });
      }
    } catch (_) {
      // Ошибка рекламы не должна мешать входу или игре.
    }
  }

  void syncPlatformVisibility({
    required bool showLobbyBanner,
    required bool gameplayActive,
  }) {
    if (adService.isEnabled &&
        lastLobbyBannerVisibility != showLobbyBanner) {
      lastLobbyBannerVisibility = showLobbyBanner;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        unawaited(adService.setBannerVisible(showLobbyBanner).catchError((_) {
          if (lastLobbyBannerVisibility == showLobbyBanner) {
            lastLobbyBannerVisibility = null;
          }
        }));
      });
    }

    if (adService.isEnabled && lastGameplayVisibility != gameplayActive) {
      lastGameplayVisibility = gameplayActive;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (!mounted) return;
        unawaited(adService.setGameplayActive(gameplayActive).catchError((_) {
          if (lastGameplayVisibility == gameplayActive) {
            lastGameplayVisibility = null;
          }
        }));
      });
    }
  }

  void showAfterGameInterstitial(String gameId) {
    if (!adService.isEnabled || !interstitialShownGameIds.add(gameId)) {
      return;
    }

    WidgetsBinding.instance.addPostFrameCallback((_) {
      if (!mounted) return;
      adService
          .showInterstitial(placement: AdPlacement.afterGameInterstitial)
          .catchError((_) {
            // Ошибка рекламы не должна влиять на завершённую партию.
          });
    });
  }

  int requestRemainingMs(Map<String, dynamic> request) {
    final expiresAt = DateTime.tryParse(request['expiresAt']?.toString() ?? '');
    if (expiresAt == null) return 0;
    final remaining = expiresAt.toLocal().difference(currentTime).inMilliseconds;
    return remaining > 0 ? remaining : 0;
  }

  // Обновляем только кнопки открытых заявок, не перестраивая всю страницу.
  void syncRequestCountdownTimer() {
    if (!mounted || publicRequests.isEmpty) {
      countdownUiTimer?.cancel();
      countdownUiTimer = null;
      return;
    }
    if (countdownUiTimer != null) return;
    countdownUiTimer = Timer.periodic(const Duration(seconds: 1), (_) {
      if (mounted && publicRequests.isNotEmpty) {
        requestUiTick.value++;
      } else {
        countdownUiTimer?.cancel();
        countdownUiTimer = null;
      }
    });
  }

  void pauseClockDisplay() {
    if (!clockDataReceived || !clockIsRunning) return;

    whiteTimeRemainingMs = clockRemainingFor('white');
    blackTimeRemainingMs = clockRemainingFor('black');
    clockIsRunning = false;
    clockReceivedAt = null;
    clockRefreshTimer?.cancel();
    clockRefreshTimer = null;
    clockRefreshInterval = null;
    clockUiTick.value++;
  }

  bool get isCorrespondenceClock {
    if (currentGameMode != null) {
      return currentGameMode == 'correspondence';
    }
    for (final game in myGames) {
      if (game['gameId']?.toString() == currentGameId) {
        return game['mode']?.toString() == 'correspondence';
      }
    }
    return false;
  }

  Duration? get desiredClockRefreshInterval {
    if (!clockDataReceived || !clockIsRunning) return null;
    final needsMillisecondDisplay =
        !isCorrespondenceClock && clockRemainingFor(clockTurn) <= 6000;
    return needsMillisecondDisplay
        ? const Duration(milliseconds: 16)
        : const Duration(seconds: 1);
  }

  void syncClockRefreshTimer() {
    final desiredInterval = desiredClockRefreshInterval;
    if (desiredInterval == clockRefreshInterval &&
        (desiredInterval == null || clockRefreshTimer != null)) {
      return;
    }

    clockRefreshTimer?.cancel();
    clockRefreshTimer = null;
    clockRefreshInterval = desiredInterval;

    if (desiredInterval == null) return;

    // Обновляем только часы через ValueNotifier, не перестраивая всю страницу.
    clockRefreshTimer = Timer.periodic(desiredInterval, (_) {
      if (!mounted || !clockDataReceived || !clockIsRunning) {
        clockRefreshTimer?.cancel();
        clockRefreshTimer = null;
        clockRefreshInterval = null;
        return;
      }

      clockUiTick.value++;

      // Переключаемся на точное отображение заранее, чтобы не пропустить
      // переход к последним пяти секундам между секундными обновлениями.
      if (desiredClockRefreshInterval != clockRefreshInterval) {
        syncClockRefreshTimer();
      }
    });
  }

  void applyClock(dynamic rawClock) {
    if (rawClock is! Map) return;

    whiteTimeRemainingMs =
        (rawClock['whiteTimeRemainingMs'] as num?)?.toInt() ?? 0;
    blackTimeRemainingMs =
        (rawClock['blackTimeRemainingMs'] as num?)?.toInt() ?? 0;
    clockTurn = rawClock['currentTurn']?.toString() ?? currentTurn;
    clockIsRunning = rawClock['isRunning'] == true;
    // Интерполяция начинается в момент получения снимка часов.
    // Сервер остаётся единственным источником истины для флага.
    clockReceivedAt = currentTime;
    clockDataReceived = true;
    clockUiTick.value++;
    syncClockRefreshTimer();
  }

  int clockRemainingFor(String color) {
    final int remaining = color == 'white'
        ? whiteTimeRemainingMs
        : blackTimeRemainingMs;

    final int elapsed = (clockIsRunning &&
            clockTurn == color &&
            clockReceivedAt != null)
        ? currentTime.difference(clockReceivedAt!).inMilliseconds
        : 0;

    final int result = remaining - elapsed;
    return result > 0 ? result : 0;
  }

  String formatClock(int milliseconds, {required bool correspondence}) {
    // В блице последние 5 секунд показываем как С.МММ.
    if (!correspondence && milliseconds <= 5000) {
      final seconds = milliseconds ~/ 1000;
      final millis = milliseconds % 1000;
      return '$seconds.${millis.toString().padLeft(3, '0')}';
    }

    final totalSeconds = (milliseconds / 1000).ceil();
    if (correspondence) {
      final days = totalSeconds ~/ 86400;
      final hours = (totalSeconds % 86400) ~/ 3600;
      final minutes = (totalSeconds % 3600) ~/ 60;
      if (days > 0) return '$daysд ${hours.toString().padLeft(2, '0')}ч';
      if (hours > 0) return '$hoursч ${minutes.toString().padLeft(2, '0')}м';
      return '$minutesм ${(totalSeconds % 60).toString().padLeft(2, '0')}с';
    }

    final minutes = totalSeconds ~/ 60;
    final seconds = totalSeconds % 60;
    return '${minutes.toString().padLeft(2, '0')}:${seconds.toString().padLeft(2, '0')}';
  }

  Widget buildClock(String color) {
    if (!clockDataReceived) return const SizedBox.shrink();

    return ValueListenableBuilder<int>(
      valueListenable: clockUiTick,
      builder: (context, _, _) {
        final isCorrespondence = isCorrespondenceClock;
        final remaining = clockRemainingFor(color);
        final isActive = clockIsRunning && clockTurn == color;
        final isCritical = !isCorrespondence && remaining <= 15000;
        final isWarning = !isCorrespondence && remaining <= 60000;

        final isWhite = color == 'white';
        final playerPanelColor = isWhite
            ? const Color(0xFF4F754F)
            : const Color(0xFFC1D9B4);
        final signalColor = isCritical
            ? Colors.redAccent
            : isWarning
                ? Colors.orangeAccent
                : isActive
                    ? const Color(0xFF35D07F)
                    : (isWhite
                        ? const Color(0xFF355535)
                        : const Color(0xFFA4C398));

        return AnimatedContainer(
          duration: const Duration(milliseconds: 180),
          constraints: const BoxConstraints(minWidth: 112),
          margin: const EdgeInsets.only(right: 10),
          padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
          decoration: BoxDecoration(
            color: isCritical
                ? const Color(0xFF512B32)
                : isWarning
                    ? const Color(0xFF493A27)
                    : playerPanelColor,
            borderRadius: BorderRadius.circular(8),
            border: Border.all(color: signalColor, width: 1.6),
          ),
          child: Text(
            formatClock(remaining, correspondence: isCorrespondence),
            textAlign: TextAlign.center,
            style: TextStyle(
              fontSize: 18,
              fontWeight: FontWeight.w800,
              color: isCritical || isWarning
                  ? signalColor
                  : isWhite
                      ? Colors.white
                      : const Color(0xFF203126),
            ),
          ),
        );
      },
    );
  }

  void connectToServer() {
    if (!mounted || isDisposing) return;

    // Never allow a release build to silently connect to localhost or use
    // an unencrypted WebSocket endpoint.
    if (const bool.fromEnvironment('dart.vm.product') &&
        !serverAddress.startsWith('wss://')) {
      setState(() {
        connectionStatus = 'Не настроен защищённый адрес сервера (WSS).';
        errorMessage = 'Укажите SERVER_WS_URL с адресом wss:// для релизной сборки.';
      });
      return;
    }

    reconnectTimer?.cancel();
    reconnectTimer = null;
    authAttempted = false;

    try {
      final newChannel = WebSocketChannel.connect(Uri.parse(serverAddress));
      channel = newChannel;

      subscription = newChannel.stream.listen(
        handleMessage,
        onError: (error) {
          // Позднее событие старого сокета не должно запускать
          // повторное подключение поверх уже открытого нового сокета.
          if (!identical(channel, newChannel)) return;
          channel = null;
          if (!mounted || isDisposing) return;
          pauseClockDisplay();
          setState(() {
            // При потере соединения снимаем оптимистичную блокировку.
            // После переподключения доска будет синхронизирована с сервером.
            if (pendingMoveGameId != null) {
              movePending = false;
              pendingMoveGameId = null;
              board = copyBoard(liveBoard);
              visible = copyVisibility(liveVisible);
              shownTurn = currentTurn;
              shownWinner = winner;
              moveAnimation = null;
              refreshBoardCells();
            }
            connectionStatus = 'Ошибка соединения. Переподключаемся...';
            errorMessage = error.toString();
          });
          scheduleReconnect();
        },
        onDone: () {
          // Игнорируем закрытие предыдущего соединения, если новое
          // уже успело стать текущим.
          if (!identical(channel, newChannel)) return;
          channel = null;
          if (!mounted || isDisposing) return;
          pauseClockDisplay();
          setState(() {
            // Не оставляем оптимистичный ход и блокировку после разрыва связи.
            if (pendingMoveGameId != null) {
              movePending = false;
              pendingMoveGameId = null;
              board = copyBoard(liveBoard);
              visible = copyVisibility(liveVisible);
              shownTurn = currentTurn;
              shownWinner = winner;
              moveAnimation = null;
              refreshBoardCells();
            }
            connectionStatus = 'Соединение закрыто. Переподключаемся...';
          });
          scheduleReconnect();
        },
      );
    } catch (error) {
      if (!mounted || isDisposing) return;
      setState(() {
        connectionStatus = 'Не удалось подключиться. Повторяем попытку...';
        errorMessage = error.toString();
      });
      scheduleReconnect();
    }
  }

  void scheduleReconnect() {
    if (!mounted || isDisposing || reconnectTimer != null) return;

    const delays = [2, 4, 8, 16, 30];
    final delaySeconds = delays[
      reconnectAttempts.clamp(0, delays.length - 1).toInt()
    ];
    reconnectAttempts++;

    reconnectTimer = Timer(Duration(seconds: delaySeconds), () {
      reconnectTimer = null;
      connectToServer();
    });
  }

  Future<void> handleAuthRequired() async {
    if (authAttempted) return;
    authAttempted = true;

    try {
      final token = await secureStorage.read(
        key: 'dark_chess_session',
      );

      if (!mounted) return;

      if (token != null && token.isNotEmpty) {
        setState(() {
          sessionStatus =
              'Сохранённый токен найден. Проверяем его на сервере...';
        });

        channel?.sink.add(jsonEncode({
          'type': 'authenticate',
          'token': token,
        }));
      } else {
        setState(() {
          authReady = true;
          connectionStatus = 'Требуется вход в аккаунт';
          sessionStatus = 'Сохранённый токен не найден в браузере.';
        });
      }
    } catch (error) {
      if (!mounted) return;
      setState(() {
        authReady = true;
        sessionStatus = 'ОШИБКА чтения сохранённой сессии: $error';
        errorMessage = 'Не удалось прочитать сохранённую сессию.';
      });
    }
  }

  void submitAuth() {
    if (channel == null || !authReady || authSubmitting) return;

    final login = loginController.text.trim();
    final password = passwordController.text;

    if (isConsentUpdateRequired) {
      if (!registrationTermsAccepted || !registrationPersonalDataConsentAccepted) {
        setState(() => errorMessage = 'Отдельно примите Пользовательское соглашение и дайте согласие на обработку персональных данных.');
        return;
      }
      setState(() {
        authSubmitting = true;
        errorMessage = '';
      });
      channel!.sink.add(jsonEncode({
        'type': 'accept_documents',
        'acceptedTerms': registrationTermsAccepted,
        'acceptedPersonalDataConsent': registrationPersonalDataConsentAccepted,
        'termsVersion': currentTermsVersion,
        'privacyPolicyVersion': currentPrivacyPolicyVersion,
        'personalDataConsentVersion': currentPersonalDataConsentVersion,
      }));
      return;
    }

    if (isRegisterMode &&
        (!registrationTermsAccepted || !registrationPersonalDataConsentAccepted)) {
      setState(() => errorMessage = 'Отдельно примите Пользовательское соглашение и дайте согласие на обработку персональных данных.');
      return;
    }

    if (login.isEmpty || password.isEmpty) {
      setState(() {
        errorMessage = 'Введите логин и пароль.';
      });
      return;
    }

    setState(() {
      authSubmitting = true;
      errorMessage = '';
    });

    channel!.sink.add(jsonEncode({
      'type': isRegisterMode ? 'register' : 'login',
      'login': login,
      'password': password,
      if (isRegisterMode) ...{
        'acceptedTerms': registrationTermsAccepted,
        'acceptedPersonalDataConsent': registrationPersonalDataConsentAccepted,
        'termsVersion': currentTermsVersion,
        'privacyPolicyVersion': currentPrivacyPolicyVersion,
        'personalDataConsentVersion': currentPersonalDataConsentVersion,
      },
    }));
  }

  Future<void> saveAuthToken(String token) async {
    try {
      await secureStorage.write(
        key: 'dark_chess_session',
        value: token,
      );

      if (!mounted) return;

      setState(() {
        sessionStatus = 'Токен успешно сохранён в браузере.';
      });
    } catch (error) {
      if (!mounted) return;

      setState(() {
        sessionStatus = 'ОШИБКА сохранения токена: $error';
        errorMessage = 'Не удалось сохранить сессию.';
      });
    }
  }

  String avatarUrl(String value) {
    if (value.startsWith('http://') || value.startsWith('https://')) {
      return value;
    }
    final base = Uri.parse(serverAddress);
    return base.replace(
      scheme: base.scheme == 'wss' ? 'https' : 'http',
      path: value,
      query: null,
      fragment: null,
    ).toString();
  }

  ImageProvider? avatarImageProvider(String? avatar) {
    if (avatar == null || avatar.isEmpty || avatar.startsWith('preset:')) {
      return null;
    }
    return NetworkImage(avatarUrl(avatar));
  }

  Widget buildAvatar(String? avatar, {double radius = 20, Color backgroundColor = const Color(0xFF285D52), Color iconColor = Colors.white}) {
    final hasNetworkImage = avatar != null &&
        avatar.isNotEmpty &&
        !avatar.startsWith('preset:');

    return CircleAvatar(
      radius: radius,
      backgroundColor: backgroundColor,
      child: hasNetworkImage
          ? ClipOval(
              child: Image.network(
                avatarUrl(avatar),
                width: radius * 2,
                height: radius * 2,
                fit: BoxFit.cover,
                gaplessPlayback: true,
                errorBuilder: (context, error, stackTrace) => Icon(
                  avatarPresetIcon(avatar),
                  color: iconColor,
                  size: radius * 1.05,
                ),
              ),
            )
          : Icon(
              avatarPresetIcon(avatar),
              color: iconColor,
              size: radius * 1.05,
            ),
    );
  }

  IconData avatarPresetIcon(String? avatar) {
    switch (avatar) {
      case 'preset:knight':
        return Icons.sports_esports;
      case 'preset:crown':
        return Icons.workspace_premium;
      case 'preset:fox':
        return Icons.pets;
      case 'preset:owl':
        return Icons.visibility;
      case 'preset:robot':
        return Icons.smart_toy;
      case 'preset:dragon':
        return Icons.whatshot;
      default:
        return Icons.person;
    }
  }

  Future<void> showAvatarPicker() async {
    final presets = <String, IconData>{
      'preset:knight': Icons.sports_esports,
      'preset:crown': Icons.workspace_premium,
      'preset:fox': Icons.pets,
      'preset:owl': Icons.visibility,
      'preset:robot': Icons.smart_toy,
      'preset:dragon': Icons.whatshot,
    };

    await showModalBottomSheet<void>(
      context: context,
      backgroundColor: const Color(0xFF1B242E),
      builder: (sheetContext) => SafeArea(
        child: Padding(
          padding: const EdgeInsets.all(18),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const Text('Выбор аватара',
                  style: TextStyle(fontSize: 18, fontWeight: FontWeight.bold)),
              const SizedBox(height: 16),
              ListTile(
                leading: const Icon(Icons.photo_library_outlined),
                title: const Text('Выбрать из галереи'),
                onTap: () async {
                  Navigator.pop(sheetContext);
                  final picker = ImagePicker();
                  final file = await picker.pickImage(
                    source: ImageSource.gallery,
                    imageQuality: 82,
                    maxWidth: 512,
                    maxHeight: 512,
                  );
                  if (file == null || !mounted) return;
                  final bytes = await file.readAsBytes();
                  if (!mounted) return;
                  if (bytes.length > 512 * 1024) {
                    ScaffoldMessenger.of(context).showSnackBar(
                      const SnackBar(
                        content: Text('Изображение слишком большое. Выберите файл до 512 КБ.'),
                      ),
                    );
                    return;
                  }
                  final lowerName = file.name.toLowerCase();
                  final mime = lowerName.endsWith('.png')
                      ? 'image/png'
                      : lowerName.endsWith('.webp')
                          ? 'image/webp'
                          : 'image/jpeg';
                  sendMessage({
                    'type': 'change_avatar',
                    'imageBase64': base64Encode(bytes),
                    'mimeType': mime,
                  });
                },
              ),
              const Divider(),
              const Align(
                alignment: Alignment.centerLeft,
                child: Text('Готовые аватары',
                    style: TextStyle(color: Colors.white70)),
              ),
              const SizedBox(height: 10),
              Wrap(
                alignment: WrapAlignment.center,
                spacing: 14,
                runSpacing: 12,
                children: presets.entries.map((entry) {
                  return InkWell(
                    borderRadius: BorderRadius.circular(40),
                    onTap: () {
                      Navigator.pop(sheetContext);
                      sendMessage({
                        'type': 'change_avatar',
                        'preset': entry.key,
                      });
                    },
                    child: CircleAvatar(
                      radius: 27,
                      backgroundColor: const Color(0xFF285D52),
                      child: Icon(entry.value, color: Colors.white, size: 27),
                    ),
                  );
                }).toList(),
              ),
              const SizedBox(height: 12),
              TextButton.icon(
                onPressed: () {
                  Navigator.pop(sheetContext);
                  sendMessage({
                    'type': 'change_avatar',
                    'preset': 'none',
                  });
                },
                icon: const Icon(Icons.person_outline),
                label: const Text('Убрать аватар'),
              ),
            ],
          ),
        ),
      ),
    );
  }

  void sendMessage(Map<String, dynamic> message) {
    if (channel == null) {
      widget.testMessageHandler?.call(message);
      return;
    }
    channel!.sink.add(jsonEncode(message));
  }

  void requestHistory() {
    if (!isAuthenticated || currentGameId == null) return;

    sendMessage({'type': 'get_history'});
  }

  void requestMyGames() {
    if (!isAuthenticated) return;
    sendMessage({'type': 'get_game_tables'});
  }

  void selectGame(String gameId) {
    plannedPremove = null;
    if (!isAuthenticated ||
        (channel == null && widget.testMessageHandler == null)) {
      return;
    }
    if (gameId == currentGameId) return;

    setState(() {
      showHistoryPage = false;
      showLeaderboardPage = false;
      currentGameId = gameId;
      possibleMovesBySquare.clear();
      currentGameMode = null;
      currentGameReadOnly = false;
      currentGameChatAllowed = false;
      movePending = false;
      pendingMoveGameId = null;
      promotionPending = false;
      historyEntries = [];
      historyLength = 0;
      lastHistoryRequestLength = -1;
      lastHistoryGameId = null;

      selectedPly = 0;
      isReviewing = false;
      selectedRow = null;
      selectedCol = null;
      highlightedSquares.clear();

      winner = null;
      gameCompleted = false;
      gameIsActive = false;
      completionReason = null;
      drawOfferBy = null;
      opponentConnectionStatus = null;
      shownWinner = null;
      currentTurn = 'white';
      shownTurn = 'white';
      whiteTimeRemainingMs = 0;
      blackTimeRemainingMs = 0;
      clockIsRunning = false;
      clockDataReceived = false;
      clockTurn = 'white';
      clockReceivedAt = null;

      liveBoard = List.generate(
        8,
        (_) => List<dynamic>.filled(8, null),
      );
      liveVisible = List.generate(
        8,
        (_) => List<bool>.filled(8, false),
      );
      board = copyBoard(liveBoard);
      visible = copyVisibility(liveVisible);

      connectionStatus = 'Переключение партии...';
      errorMessage = '';
      refreshBoardCells();
    });

    sendMessage({
      'type': 'select_game',
      'gameId': gameId,
    });
  }

  Future<void> handleChatModerationAction({
    required Map<String, dynamic> item,
    required String chatType,
    String? chatId,
  }) async {
    final targetUserId = item['authorId']?.toString() ?? '';
    final messageId = item['id']?.toString() ?? '';
    if (targetUserId.isEmpty || messageId.isEmpty || targetUserId == currentUserId) return;

    final action = await showModalBottomSheet<String>(
      context: context,
      backgroundColor: const Color(0xFF1B242E),
      builder: (sheetContext) => SafeArea(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          children: [
            ListTile(
              leading: const Icon(Icons.flag_outlined, color: Colors.orangeAccent),
              title: const Text('Пожаловаться на сообщение'),
              onTap: () => Navigator.pop(sheetContext, 'report'),
            ),
            ListTile(
              leading: const Icon(Icons.block, color: Colors.redAccent),
              title: const Text('Заблокировать пользователя'),
              onTap: () => Navigator.pop(sheetContext, 'block'),
            ),
          ],
        ),
      ),
    );
    if (!mounted || action == null) return;

    if (action == 'block') {
      final confirmed = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          title: const Text('Заблокировать пользователя?'),
          content: const Text(
            'Сообщения этого пользователя больше не будут показываться вам в чатах.',
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: const Text('Отмена'),
            ),
            ElevatedButton(
              onPressed: () => Navigator.pop(dialogContext, true),
              child: const Text('Заблокировать'),
            ),
          ],
        ),
      );
      if (confirmed == true) {
        sendMessage({
          'type': 'block_chat_user',
          'targetUserId': targetUserId,
        });
      }
      return;
    }

    if (action == 'report') {
      String reason = 'Оскорбления или травля';
      final detailsController = TextEditingController();
      final submitted = await showDialog<bool>(
        context: context,
        builder: (dialogContext) => StatefulBuilder(
          builder: (context, updateDialog) => AlertDialog(
            title: const Text('Жалоба на сообщение'),
            content: SizedBox(
              width: 380,
              child: Column(
                mainAxisSize: MainAxisSize.min,
                children: [
                  DropdownButtonFormField<String>(
                    initialValue: reason,
                    isExpanded: true,
                    decoration: const InputDecoration(labelText: 'Причина'),
                    items: const [
                      'Оскорбления или травля',
                      'Спам или реклама',
                      'Неприемлемый контент',
                      'Угроза или преследование',
                      'Нарушение авторских прав',
                      'Другое',
                    ].map((value) => DropdownMenuItem(
                      value: value,
                      child: Text(value),
                    )).toList(),
                    onChanged: (value) {
                      if (value != null) updateDialog(() => reason = value);
                    },
                  ),
                  const SizedBox(height: 12),
                  TextField(
                    controller: detailsController,
                    maxLength: 1000,
                    minLines: 2,
                    maxLines: 4,
                    decoration: const InputDecoration(
                      labelText: 'Комментарий (необязательно)',
                      border: OutlineInputBorder(),
                    ),
                  ),
                ],
              ),
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext, false),
                child: const Text('Отмена'),
              ),
              ElevatedButton(
                onPressed: () => Navigator.pop(dialogContext, true),
                child: const Text('Отправить жалобу'),
              ),
            ],
          ),
        ),
      );
      final details = detailsController.text.trim();
      detailsController.dispose();
      if (submitted == true) {
        sendMessage({
          'type': 'report_chat_message',
          'chatType': chatType,
          'chatId': chatId,
          'messageId': messageId,
          'reason': reason,
          'details': details,
        });
      }
    }
  }

  void scrollGameChatToBottom() {
    if (!gameChatScrollController.hasClients) return;
    gameChatScrollController.animateTo(
      gameChatScrollController.position.maxScrollExtent,
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOut,
    );
  }

  Future<void> openGameChat() async {
    final gameId = currentGameId;
    if (gameId == null || !currentGameChatAllowed) return;
    final opponentNickname = playerColor == 'white'
        ? currentGameBlackNickname
        : currentGameWhiteNickname;
    final chatTitle = 'Чат с ${opponentNickname?.trim().isNotEmpty == true ? opponentNickname : 'Соперником'}';

    gameChatDialogOpen = true;
    sendMessage({'type': 'get_game_chat', 'gameId': gameId});

    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (chatContext) => StatefulBuilder(
          builder: (context, updateChat) {
            gameChatDialogSetState = updateChat;
            return Scaffold(
              backgroundColor: const Color(0xFF10151D),
              appBar: AppBar(
                backgroundColor: const Color(0xFF171F29),
                title: Text(chatTitle),
                leading: IconButton(
                  tooltip: 'Закрыть чат',
                  onPressed: () => Navigator.pop(chatContext),
                  icon: const Icon(Icons.close),
                ),
              ),
              body: SafeArea(
                child: Column(
                  children: [
                    Expanded(
                      child: gameChatMessages.isEmpty
                          ? const Center(
                              child: Text(
                                'Сообщений пока нет.',
                                style: TextStyle(color: Colors.white60),
                              ),
                            )
                          : ListView.builder(
                              controller: gameChatScrollController,
                              padding: const EdgeInsets.all(12),
                              itemCount: gameChatMessages.length,
                              itemBuilder: (context, index) {
                                final item = gameChatMessages[index];
                                final mine = item['authorId'] == currentUserId;
                                final time = DateTime.tryParse(
                                  item['createdAt']?.toString() ?? '',
                                )?.toLocal();
                                return Align(
                                  alignment: mine
                                      ? Alignment.centerRight
                                      : Alignment.centerLeft,
                                  child: Container(
                                    constraints: const BoxConstraints(maxWidth: 520),
                                    margin: const EdgeInsets.symmetric(vertical: 4),
                                    padding: const EdgeInsets.all(10),
                                    decoration: BoxDecoration(
                                      color: mine
                                          ? const Color(0xFF285D52)
                                          : const Color(0xFF293541),
                                      borderRadius: BorderRadius.circular(9),
                                    ),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Expanded(
                                              child: Text(
                                                mine ? 'Вы' : (item['authorNickname']?.toString() ?? 'Игрок'),
                                                style: const TextStyle(
                                                  fontSize: 11,
                                                  color: Color(0xFF55C6A9),
                                                  fontWeight: FontWeight.bold,
                                                ),
                                              ),
                                            ),
                                            if (!mine)
                                              IconButton(
                                                tooltip: 'Пожаловаться или заблокировать',
                                                visualDensity: VisualDensity.compact,
                                                padding: EdgeInsets.zero,
                                                constraints: const BoxConstraints.tightFor(width: 32, height: 32),
                                                onPressed: () => handleChatModerationAction(
                                                  item: item,
                                                  chatType: 'game',
                                                  chatId: gameId,
                                                ),
                                                icon: const Icon(Icons.more_vert, size: 18),
                                              ),
                                          ],
                                        ),
                                        const SizedBox(height: 3),
                                        Text(item['text']?.toString() ?? ''),
                                        if (time != null)
                                          Align(
                                            alignment: Alignment.bottomRight,
                                            child: Text(
                                              '${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}',
                                              style: const TextStyle(
                                                fontSize: 10,
                                                color: Colors.white54,
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                );
                              },
                            ),
                    ),
                    Container(
                      padding: EdgeInsets.fromLTRB(
                        12, 8, 12, 8 + MediaQuery.viewInsetsOf(context).bottom,
                      ),
                      color: const Color(0xFF171F29),
                      child: Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: gameChatController,
                              maxLength: 1000,
                              minLines: 1,
                              maxLines: 4,
                              decoration: const InputDecoration(
                                hintText: 'Сообщение...',
                                counterText: '',
                                border: OutlineInputBorder(),
                              ),
                              onSubmitted: (_) {
                                final text = gameChatController.text.trim();
                                if (text.isEmpty || currentGameId != gameId) return;
                                sendMessage({
                                  'type': 'send_game_chat',
                                  'gameId': gameId,
                                  'text': text,
                                });
                                gameChatController.clear();
                                updateChat(() {});
                              },
                            ),
                          ),
                          const SizedBox(width: 8),
                          IconButton(
                            constraints: const BoxConstraints.tightFor(
                              width: 56, height: 56,
                            ),
                            tooltip: 'Отправить',
                            onPressed: () {
                              final text = gameChatController.text.trim();
                              if (text.isEmpty || currentGameId != gameId) return;
                              sendMessage({
                                'type': 'send_game_chat',
                                'gameId': gameId,
                                'text': text,
                              });
                              gameChatController.clear();
                              updateChat(() {});
                            },
                            icon: const Icon(
                              Icons.send,
                              size: 28,
                              color: Color(0xFF55C6A9),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        ),
      ),
    );
    gameChatDialogOpen = false;
    gameChatDialogSetState = null;
  }

  void scrollGlobalChatToBottom() {
    if (!globalChatScrollController.hasClients) return;
    globalChatScrollController.animateTo(
      globalChatScrollController.position.maxScrollExtent,
      duration: const Duration(milliseconds: 220),
      curve: Curves.easeOut,
    );
  }

  Future<void> openGlobalChat() async {
    globalChatDialogOpen = true;
    globalChatUnreadCount = 0;
    globalChatPlayers = [];
    setState(() {});
    sendMessage({'type': 'join_global_chat'});
    sendMessage({'type': 'get_global_chat'});

    await Navigator.of(context).push<void>(
      MaterialPageRoute(
        builder: (chatContext) => StatefulBuilder(
          builder: (context, updateChat) {
            globalChatDialogSetState = updateChat;
            return Scaffold(
              backgroundColor: const Color(0xFF10151D),
              appBar: AppBar(
                backgroundColor: const Color(0xFF171F29),
                title: const Text('Общий чат'),
                leading: IconButton(
                  tooltip: 'Закрыть чат',
                  onPressed: () => Navigator.pop(chatContext),
                  icon: const Icon(Icons.close, size: 32),
                ),
              ),
              body: SafeArea(
                child: Column(
                  children: [
                    Padding(
                      padding: const EdgeInsets.fromLTRB(16, 8, 16, 10),
                      child: Align(
                        alignment: Alignment.centerLeft,
                        child: Text(
                          'Сейчас в чате: ${globalChatPlayers.isEmpty ? '—' : globalChatPlayers.map((player) {
                            final playerId = player['userId']?.toString();
                            return playerId == currentUserId
                                ? 'Вы'
                                : (player['nickname']?.toString().trim().isNotEmpty == true
                                    ? player['nickname'].toString()
                                    : 'Игрок');
                          }).join(', ')}',
                          style: const TextStyle(
                            color: Color(0xFF91A0B2),
                            fontSize: 13,
                            fontWeight: FontWeight.w500,
                          ),
                        ),
                      ),
                    ),
                    Expanded(
                      child: globalChatMessages.isEmpty
                          ? const Center(
                              child: Text(
                                'Сообщений пока нет.',
                                style: TextStyle(color: Colors.white60),
                              ),
                            )
                          : ListView.builder(
                              controller: globalChatScrollController,
                              padding: const EdgeInsets.all(12),
                              itemCount: globalChatMessages.length,
                              itemBuilder: (context, index) {
                                final item = globalChatMessages[index];
                                final mine = item['authorId'] == currentUserId;
                                final time = DateTime.tryParse(
                                  item['createdAt']?.toString() ?? '',
                                )?.toLocal();
                                return Align(
                                  alignment: mine
                                      ? Alignment.centerRight
                                      : Alignment.centerLeft,
                                  child: Container(
                                    constraints: const BoxConstraints(maxWidth: 520),
                                    margin: const EdgeInsets.symmetric(vertical: 4),
                                    padding: const EdgeInsets.all(10),
                                    decoration: BoxDecoration(
                                      color: mine
                                          ? const Color(0xFF285D52)
                                          : const Color(0xFF293541),
                                      borderRadius: BorderRadius.circular(9),
                                    ),
                                    child: Column(
                                      crossAxisAlignment: CrossAxisAlignment.start,
                                      children: [
                                        Row(
                                          children: [
                                            Expanded(
                                              child: Text(
                                                mine ? 'Вы' : (item['authorNickname']?.toString() ?? 'Игрок'),
                                                style: const TextStyle(
                                                  fontSize: 11,
                                                  color: Color(0xFF55C6A9),
                                                  fontWeight: FontWeight.bold,
                                                ),
                                              ),
                                            ),
                                            if (!mine)
                                              IconButton(
                                                tooltip: 'Пожаловаться или заблокировать',
                                                visualDensity: VisualDensity.compact,
                                                padding: EdgeInsets.zero,
                                                constraints: const BoxConstraints.tightFor(width: 32, height: 32),
                                                onPressed: () => handleChatModerationAction(
                                                  item: item,
                                                  chatType: 'global',
                                                ),
                                                icon: const Icon(Icons.more_vert, size: 18),
                                              ),
                                          ],
                                        ),
                                        const SizedBox(height: 3),
                                        Text(item['text']?.toString() ?? ''),
                                        if (time != null)
                                          Align(
                                            alignment: Alignment.bottomRight,
                                            child: Text(
                                              '${time.hour.toString().padLeft(2, '0')}:${time.minute.toString().padLeft(2, '0')}',
                                              style: const TextStyle(
                                                fontSize: 10,
                                                color: Colors.white54,
                                              ),
                                            ),
                                          ),
                                      ],
                                    ),
                                  ),
                                );
                              },
                            ),
                    ),
                    Container(
                      padding: EdgeInsets.fromLTRB(
                        12, 8, 12, 8 + MediaQuery.viewInsetsOf(context).bottom,
                      ),
                      color: const Color(0xFF171F29),
                      child: Row(
                        children: [
                          Expanded(
                            child: TextField(
                              controller: globalChatController,
                              maxLength: 1000,
                              minLines: 1,
                              maxLines: 4,
                              decoration: const InputDecoration(
                                hintText: 'Сообщение...',
                                counterText: '',
                                border: OutlineInputBorder(),
                              ),
                              onSubmitted: (_) {
                                final text = globalChatController.text.trim();
                                if (text.isEmpty) return;
                                sendMessage({
                                  'type': 'send_global_chat',
                                  'text': text,
                                });
                                globalChatController.clear();
                                updateChat(() {});
                              },
                            ),
                          ),
                          const SizedBox(width: 8),
                          IconButton(
                            constraints: const BoxConstraints.tightFor(
                              width: 56, height: 56,
                            ),
                            tooltip: 'Отправить',
                            onPressed: () {
                              final text = globalChatController.text.trim();
                              if (text.isEmpty) return;
                              sendMessage({
                                'type': 'send_global_chat',
                                'text': text,
                              });
                              globalChatController.clear();
                              updateChat(() {});
                            },
                            icon: const Icon(
                              Icons.send,
                              size: 28,
                              color: Color(0xFF55C6A9),
                            ),
                          ),
                        ],
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        ),
      ),
    );
    globalChatDialogOpen = false;
    globalChatDialogSetState = null;
    globalChatPlayers = [];
    sendMessage({'type': 'leave_global_chat'});
    if (mounted) setState(() {});
  }

  void handleMessage(dynamic rawData) {
    try {
      final decoded = jsonDecode(rawData.toString());
      if (decoded is! Map<String, dynamic>) return;
      if (!mounted) return;

      final message = decoded;

      // Тики часов не должны перестраивать весь экран и игровую доску.
      if (message['type'] == 'clock_tick') {
        final tickGameId = message['gameId']?.toString();
        if (tickGameId != null && tickGameId == currentGameId) {
          applyClock(message['clock']);
        }
        return;
      }


      // Чаты и список онлайн-игроков обновляют собственные диалоги.
      // Не перестраиваем из-за этих сообщений всю страницу с шахматной доской.
      if (message['type'] == 'chat_report_result') {
        final text = message['message']?.toString() ?? 'Результат отправки жалобы неизвестен.';
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(content: Text(text)));
        return;
      }

      if (message['type'] == 'chat_user_block_updated') {
        final success = message['success'] == true;
        ScaffoldMessenger.of(context).showSnackBar(SnackBar(
          content: Text(success
              ? 'Пользователь заблокирован.'
              : 'Не удалось заблокировать пользователя.'),
        ));
        return;
      }

      if (message['type'] == 'global_chat_presence') {
        final players = message['players'];
        globalChatPlayers = players is List
            ? players
                .whereType<Map>()
                .map((player) => Map<String, dynamic>.from(player))
                .toList()
            : [];
        globalChatDialogSetState?.call(() {});
        return;
      }

      if (message['type'] == 'global_chat') {
        final rawGlobalMessages = message['messages'];
        globalChatMessages = rawGlobalMessages is List
            ? rawGlobalMessages
                .whereType<Map>()
                .map((item) => Map<String, dynamic>.from(item))
                .toList()
            : [];
        globalChatUnreadCount = globalChatDialogOpen
            ? 0
            : ((message['unreadCount'] as num?)?.toInt() ?? 0);
        WidgetsBinding.instance.addPostFrameCallback((_) {
          if (!mounted) return;
          if (globalChatDialogOpen) {
            // Новые сообщения в открытом чате сразу помечаются прочитанными.
            sendMessage({'type': 'mark_global_chat_read'});
            globalChatDialogSetState?.call(() {});
            scrollGlobalChatToBottom();
          } else {
            setState(() {});
          }
        });
        return;
      }

      if (message['type'] == 'game_chat') {
        final chatGameId = message['gameId']?.toString();
        if (chatGameId == null) return;
        final unread = (message['unreadCount'] as num?)?.toInt() ?? 0;
        gameChatUnreadByGame[chatGameId] = unread;
        if (chatGameId == currentGameId) {
          gameChatUnreadCount = unread;
          // Обновляем кнопку чата, когда новое сообщение пришло
          // в открытую партию, но сам экран переписки закрыт.
          if (!gameChatDialogOpen) {
            setState(() {});
          }
          final rawMessages = message['messages'];
          gameChatMessages = rawMessages is List
              ? rawMessages
                  .whereType<Map>()
                  .map((item) => Map<String, dynamic>.from(item))
                  .toList()
              : [];
          if (gameChatDialogOpen && unread > 0) {
            WidgetsBinding.instance.addPostFrameCallback((_) {
              if (mounted && gameChatDialogOpen && currentGameId == chatGameId) {
                sendMessage({
                  'type': 'get_game_chat',
                  'gameId': chatGameId,
                });
              }
            });
          }
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted && gameChatDialogOpen) {
              gameChatDialogSetState?.call(() {});
              scrollGameChatToBottom();
            }
          });
        }
        return;
      }

      if (message['type'] == 'online_players') {
        final players = message['players'];
        onlinePlayers = players is List
            ? players
                .whereType<Map>()
                .map((player) => Map<String, dynamic>.from(player))
                .toList()
            : [];
        isLoadingOnlinePlayers = false;
        onlinePlayersDialogSetState?.call(() {});
        return;
      }

      bool shouldRequestHistory = false;

      // Эти данные используются только в лобби и на странице рейтинга.
      // Пока открыта игровая доска, их получение не должно запускать
      // повторное построение всего игрового экрана и 64 клеток доски.
      final messageType = message['type']?.toString();
      final isGameplayScreenVisible = currentGameId != null &&
          !showLeaderboardPage &&
          !showHistoryPage;
      final isBackgroundLobbyUpdate = isGameplayScreenVisible &&
          (messageType == 'leaderboard' ||
              messageType == 'invitations' ||
              messageType == 'public_requests');

      void processMessage() {
        switch (message['type']) {
          case 'auth_required':
            serverVersion = (message['serverVersion'] as num?)?.toInt();
            currentTermsVersion = message['termsVersion']?.toString() ?? currentTermsVersion;
            currentPrivacyPolicyVersion = message['privacyPolicyVersion']?.toString() ?? currentPrivacyPolicyVersion;
            currentPersonalDataConsentVersion = message['personalDataConsentVersion']?.toString() ?? currentPersonalDataConsentVersion;
            break;

          case 'consent_required':
            myGames = [];
            isAuthenticated = false;
            currentUserId = null;
            isConsentUpdateRequired = true;
            isRegisterMode = false;
            registrationTermsAccepted = false;
            registrationPersonalDataConsentAccepted = false;
            currentTermsVersion = message['termsVersion']?.toString() ?? currentTermsVersion;
            currentPrivacyPolicyVersion = message['privacyPolicyVersion']?.toString() ?? currentPrivacyPolicyVersion;
            currentPersonalDataConsentVersion = message['personalDataConsentVersion']?.toString() ?? currentPersonalDataConsentVersion;
            authReady = true;
            authSubmitting = false;
            connectionStatus = 'Требуется подтверждение документов';
            errorMessage = message['message']?.toString() ?? 'Для продолжения подтвердите актуальные документы.';
            break;

          case 'auth_success':
            myGames = [];
            isAuthenticated = true;
            isConsentUpdateRequired = false;
            registrationTermsAccepted = false;
            registrationPersonalDataConsentAccepted = false;
            authReady = false;
            authSubmitting = false;
            reconnectAttempts = 0;
            currentUserId = message['userId']?.toString();
            final authProfile = message['profile'];
            if (authProfile is Map) {
              currentUserNickname = authProfile['nickname']?.toString();
              currentUserAvatar = authProfile['avatar']?.toString();
              currentUserNotificationsEnabled =
                  authProfile['notificationsEnabled'] == true;
            }
            connectionStatus = 'Аккаунт подтверждён';
            errorMessage = '';
            sendMessage({'type': 'get_game_tables'});
            if (currentUserNotificationsEnabled) {
              unawaited(_refreshPushToken());
            }
            final pendingGameId = _pendingPushGameId;
            if (pendingGameId != null && pendingGameId.isNotEmpty) {
              _pendingPushGameId = null;
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (mounted && isAuthenticated) selectGame(pendingGameId);
              });
            }
            break;

          case 'lobby':
            connectionStatus =
                message['message']?.toString() ?? 'Вы в сети.';
            break;

          case 'game_tables':
            final receivedMine = message['myGames'];
            final receivedAll = message['allGames'];
            myGames = receivedMine is List
                ? receivedMine.whereType<Map>()
                    .map((item) => Map<String, dynamic>.from(item)).toList()
                : [];
            allGames = receivedAll is List
                ? receivedAll.whereType<Map>()
                    .map((item) => Map<String, dynamic>.from(item)).toList()
                : [];
            activeGameCount =
                (message['activeGameCount'] as num?)?.toInt() ?? 0;
            gameChatUnreadByGame
              ..clear()
              ..addEntries(myGames.map((game) {
                final gameId = game['gameId']?.toString();
                final unread =
                    (game['chatUnreadCount'] as num?)?.toInt() ?? 0;
                return MapEntry(gameId ?? '', unread);
              }).where((entry) => entry.key.isNotEmpty));
            break;

          case 'my_games':
  final receivedGames = message['games'];

  // Сохраняем и активные, и завершённые партии.
  myGames = receivedGames is List
      ? receivedGames
          .whereType<Map>()
          .map((item) => Map<String, dynamic>.from(item))
          .toList()
      : [];
  activeGameCount =
      (message['activeGameCount'] as num?)?.toInt() ?? activeGameCount;

  // Обновляем обе таблицы после серверных изменений партий.
  sendMessage({'type': 'get_game_tables'});

  // Не сбрасываем выбранную партию автоматически.
  // Это позволяет оставить финальную доску на экране.
  // Переключение между партиями выполняется пользователем.

  break;

          case 'game_discarded':
            final discardedGameId = message['gameId']?.toString();

            if (discardedGameId == null || discardedGameId.isEmpty) {
              break;
            }

            // Удаляем несостоявшуюся партию из локального списка.
            myGames.removeWhere(
              (game) => game['gameId']?.toString() == discardedGameId,
            );

            // Если эта партия была открыта, возвращаем игрока в лобби.
            if (currentGameId == discardedGameId) {
              currentGameId = null;
              playerColor = null;
              currentTurn = 'white';
              winner = null;
              gameCompleted = false;
              gameIsActive = false;
              currentGameMode = null;
              currentGameReadOnly = false;
              currentGameChatAllowed = false;
              completionReason = null;
              drawOfferBy = null;
              plannedPremove = null;
              opponentConnectionStatus = null;
              whiteTimeRemainingMs = 0;
              blackTimeRemainingMs = 0;
              clockIsRunning = false;
              clockDataReceived = false;
              clockTurn = 'white';
              clockReceivedAt = null;
              shownTurn = 'white';
              shownWinner = null;
              historyLength = 0;
              movePending = false;
              pendingMoveGameId = null;
              historyEntries = [];
              selectedPly = 0;
              isReviewing = false;
              lastHistoryRequestLength = -1;
              lastHistoryGameId = null;
              selectedRow = null;
              selectedCol = null;
              highlightedSquares.clear();

              liveBoard = List.generate(
                8,
                (_) => List<dynamic>.filled(8, null),
              );
              liveVisible = List.generate(
                8,
                (_) => List<bool>.filled(8, false),
              );
              board = copyBoard(liveBoard);
              visible = copyVisibility(liveVisible);
            }

            errorMessage = message['message']?.toString() ??
                'Партия не состоялась.';
            connectionStatus = 'Партия удалена';
            break;

          case 'premove_set':
            if (message['gameId']?.toString() == currentGameId) {
              setState(() {
                // Сохраняем подсказки, которые были доступны до планирования.
                // Во время хода соперника сервер может не присылать их повторно.
                final savedMoves = plannedPremove?['moves'];
                plannedPremove = {
                  'from': Map<String, dynamic>.from(message['from'] as Map),
                  'to': Map<String, dynamic>.from(message['to'] as Map),
                  'piece': Map<String, dynamic>.from(message['piece'] as Map),
                  'moves': savedMoves is Set<String>
                      ? Set<String>.from(savedMoves)
                      : <String>{},
                };
                selectedRow = null;
                selectedCol = null;
                highlightedSquares.clear();
                errorMessage = '';
              });
            }
            break;

          case 'premove_cancelled':
            if (message['gameId']?.toString() == currentGameId) {
              setState(() {
                plannedPremove = null;
                errorMessage = message['reason']?.toString() ?? 'План хода отменён.';
              });
            }
            break;

          case 'premove_executed':
            if (message['gameId']?.toString() == currentGameId) {
              setState(() {
                plannedPremove = null;
                errorMessage = 'Запланированный ход выполнен.';
              });
            }
            break;

          case 'rematch_available':
            final offerId = message['offerId']?.toString();
            if (offerId != null &&
                offerId.isNotEmpty &&
                !pendingRematchOffers.any(
                  (offer) => offer['offerId']?.toString() == offerId,
                )) {
              pendingRematchOffers.add(Map<String, dynamic>.from(message));
            }
            if (!rematchDialogOpen && pendingRematchOffers.isNotEmpty) {
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (mounted) showNextRematchDialog();
              });
            }
            break;

          case 'possible_moves':
            final movesGameId = message['gameId']?.toString();
            if (movesGameId == null || movesGameId != currentGameId) break;
            final movesColor = message['color']?.toString();
            if (movesColor != playerColor) break;
            final rawMoves = message['moves'];
            if (rawMoves is! Map) break;

            final updatedMoves = <String, Set<String>>{};
            for (final entry in rawMoves.entries) {
              final destinations = entry.value;
              if (destinations is! List) continue;

              final destinationSquares = <String>{};
              for (final position in destinations) {
                if (position is! Map) continue;
                destinationSquares.add(
                  '${position['row']},${position['col']}',
                );
              }
              updatedMoves[entry.key.toString()] = destinationSquares;
            }

            possibleMovesBySquare = updatedMoves;
            if (selectedRow != null && selectedCol != null) {
              highlightedSquares = getServerPossibleMoves(
                selectedRow!,
                selectedCol!,
              );
            }
            break;

          case 'game_state':
            final previousGameId = currentGameId;
            final previousHistoryLength = historyLength;
            final wasGameCompleted = gameCompleted;
            final previousDrawOfferBy = drawOfferBy;
            final hadOptimisticMove = movePending;
            final incomingGameId = message['gameId']?.toString();

            // Сервер может прислать обновление другой партии.
            // Не позволяем ему изменить доску открытой партии.
            if (incomingGameId == null) break;

            if (currentGameId == null) {
              // Не открываем завершённую партию автоматически,
              // даже если такое состояние пришло от сервера.
              if (message['winner'] != null || message['completedAt'] != null) {
                break;
              }
              currentGameId = incomingGameId;
            }

            if (incomingGameId != currentGameId) break;

            // liveBoard не изменяется до присваивания nextBoard ниже.
            // Поэтому для сравнения и анимации достаточно ссылки на текущую
            // доску — копировать все 64 клетки при каждом сообщении не нужно.
            final previousBoard = liveBoard;

            if (previousGameId != incomingGameId) {
              plannedPremove = null;
            }

            playerColor = message['color']?.toString();
            currentGameWhiteNickname =
                message['whiteNickname']?.toString() ?? currentGameWhiteNickname;
            currentGameBlackNickname =
                message['blackNickname']?.toString() ?? currentGameBlackNickname;
            currentGameWhiteUserId = message['whiteUserId']?.toString();
            currentGameBlackUserId = message['blackUserId']?.toString();
            currentGameWhiteAvatar = message['whiteAvatar']?.toString();
            currentGameBlackAvatar = message['blackAvatar']?.toString();
            currentGameMode = message['mode']?.toString() ?? currentGameMode;
            currentTurn = message['currentTurn']?.toString() ?? 'white';
            winner = message['winner']?.toString();
            gameCompleted = message['completedAt'] != null;
            final justCompleted = !wasGameCompleted && gameCompleted;
            if (justCompleted) {
              // После завершения остаёмся на доске и переходим в режим истории.
              isReviewing = true;
              plannedPremove = null;
              selectedRow = null;
              selectedCol = null;
              highlightedSquares.clear();
            }
            gameIsActive = message['isActive'] == true;
            currentGameReadOnly = message['readOnly'] == true;
            currentGameChatAllowed = message['chatAllowed'] == true;
            completionReason = message['completionReason']?.toString();
            drawOfferBy = message['drawOfferBy']?.toString();
            if (previousDrawOfferBy != drawOfferBy &&
                (errorMessage == 'Соперник отклонил предложение ничьей.' ||
                    errorMessage == 'Предложение ничьей истекло после хода соперника.')) {
              errorMessage = '';
            }
            historyLength = (message['historyLength'] as num?)?.toInt() ?? 0;
            if (pendingMoveGameId == incomingGameId) {
              movePending = false;
              pendingMoveGameId = null;
            }
            promotionPending = false;
            applyClock(message['clock']);

            final rawBoard = message['board'];
            final rawVisible = message['visible'];
            final rawCastlingMoves = message['castlingMoves'];

            if (rawBoard is! List || rawVisible is! List) break;

            final nextBoard = List.generate(
              8,
              (row) => List<dynamic>.from(rawBoard[row] as List),
            );

            // После завершения партии туман снимается для обоих игроков.
            // Серверная/историческая матрица видимости может содержать
            // старые скрытые клетки, поэтому здесь раскрываем всю доску.
            liveVisible = gameCompleted
                ? List.generate(8, (_) => List<bool>.filled(8, true))
                : List.generate(
                    8,
                    (row) => List<bool>.from(rawVisible[row] as List),
                  );
            castlingMoves = rawCastlingMoves is List
                ? rawCastlingMoves.map((move) => move.toString()).toSet()
                : <String>{};
            for (final move in castlingMoves) {
              final coordinates = move.split(',');
              if (coordinates.length != 2) continue;
              final row = int.tryParse(coordinates[0]);
              final col = int.tryParse(coordinates[1]);
              if (row != null && col != null && row >= 0 && row < 8 && col >= 0 && col < 8) {
                liveVisible[row][col] = true;
              }
            }

            if (!isReviewing &&
                !hadOptimisticMove &&
                previousGameId == incomingGameId &&
                historyLength == previousHistoryLength + 1) {
              moveAnimation = findMoveAnimation(previousBoard, nextBoard);
            } else {
              // Наш ход уже был показан локально — не проигрываем его второй раз.
              moveAnimation = null;
            }

            liveBoard = nextBoard;

            if (!isReviewing || justCompleted) {
              // При первом сообщении о завершении обязательно показываем
              // последнюю позицию, даже если режим истории включён выше.
              board = liveBoard;
              visible = liveVisible;
              shownTurn = currentTurn;
              shownWinner = winner;
              selectedPly = historyLength > 0 ? historyLength - 1 : 0;
            }

            final samePosition =
                previousGameId == incomingGameId &&
                boardsEqual(previousBoard, nextBoard);

            if (!samePosition || hadOptimisticMove) {
              selectedRow = null;
              selectedCol = null;
              highlightedSquares.clear();
            } else if (selectedRow != null && selectedCol != null) {
              // Повторная отправка того же состояния не должна снимать
              // выделение фигуры и подсказки возможных ходов.
              highlightedSquares =
                  getServerPossibleMoves(selectedRow!, selectedCol!);
            }
            errorMessage = '';
            connectionStatus = gameCompleted ? 'Партия завершена' : 'Партия активна';

            if (lastHistoryGameId != incomingGameId ||
                historyLength != lastHistoryRequestLength) {
              lastHistoryGameId = incomingGameId;
              lastHistoryRequestLength = historyLength;
              shouldRequestHistory = true;
            }
            break;

          case 'game_history':
            final historyGameId = message['gameId']?.toString();

            if (historyGameId == null ||
                historyGameId != currentGameId) {
              break;
            }

            final entries = message['entries'];

            if (entries is List) {
              historyEntries = entries
                  .whereType<Map>()
                  .map((entry) {
                    final preparedEntry = Map<String, dynamic>.from(entry);
                    final rawBoard = preparedEntry['board'];
                    final rawVisible = preparedEntry['visible'];

                    // Подготавливаем матрицы один раз при получении истории,
                    // чтобы не копировать их при каждом переходе между ходами.
                    if (rawBoard is List) {
                      preparedEntry['board'] = rawBoard
                          .whereType<List>()
                          .map((row) => List<dynamic>.from(row))
                          .toList();
                    }
                    if (rawVisible is List) {
                      preparedEntry['visible'] = rawVisible
                          .whereType<List>()
                          .map((row) => List<bool>.from(row))
                          .toList();
                    }

                    return preparedEntry;
                  })
                  .toList();

              if (historyEntries.isNotEmpty) {
                if (!isReviewing) {
                  selectedPly = historyEntries.length - 1;
                } else {
                  selectedPly = selectedPly.clamp(
                    0,
                    historyEntries.length - 1,
                  );
                }

                showHistoryPosition(selectedPly);
              }
            }
            break;

          case 'leaderboard':
            final players = message['players'];
            leaderboardPlayers = players is List
                ? players.whereType<Map>()
                    .map((player) => Map<String, dynamic>.from(player))
                    .toList()
                : [];
            isLoadingLeaderboard = false;
            break;

          case 'invitations':
            final receivedInvitations = message['invitations'];
            invitations = receivedInvitations is List
                ? receivedInvitations
                    .whereType<Map>()
                    .map((item) => Map<String, dynamic>.from(item))
                    .toList()
                : [];
            break;

          case 'public_requests':
            final receivedRequests = message['requests'];
            final receivedMyRequests = message['myRequests'];
            publicRequests = receivedRequests is List
                ? receivedRequests
                    .whereType<Map>()
                    .map((item) => Map<String, dynamic>.from(item))
                    .toList()
                : [];
            syncRequestCountdownTimer();
            myPublicRequests = receivedMyRequests is List
                ? receivedMyRequests
                    .whereType<Map>()
                    .map((item) => Map<String, dynamic>.from(item))
                    .toList()
                : [];
            break;

          case 'public_profile':
            publicProfile = Map<String, dynamic>.from(message);
            isLoadingPublicProfile = false;
            final receivedProfile = Map<String, dynamic>.from(
              message['profile'] ?? {},
            );
            if (publicProfileUserId == currentUserId) {
              currentUserNickname =
                  receivedProfile['nickname']?.toString();
              currentUserAvatar =
                  receivedProfile['avatar']?.toString();
            }
            if (openProfileAfterResponse) {
              openProfileAfterResponse = false;
              WidgetsBinding.instance.addPostFrameCallback((_) {
                if (mounted) showPublicProfile();
              });
            }
            break;

          case 'profile_updated':
            errorMessage = '';
            if (message['profile'] is Map) {
              final updatedProfile =
                  Map<String, dynamic>.from(message['profile']);
              final notificationPreference =
                  updatedProfile['notificationsEnabled'];
              if (notificationPreference is bool) {
                currentUserNotificationsEnabled = notificationPreference;
                if (notificationPreference) {
                  _registerPushTokenIfReady();
                } else {
                  final token = _pushToken;
                  if (token != null && token.isNotEmpty) {
                    sendMessage({
                      'type': 'unregister_push_token',
                      'token': token,
                    });
                  }
                }
              }
            }
            if (message['profile'] is Map && publicProfile != null) {
              publicProfile = {
                ...publicProfile!,
                'profile': Map<String, dynamic>.from(message['profile']),
              };
            }
            if (mounted) setState(() {});
            break;

          case 'avatar_updated':
            errorMessage = '';
            if (message['profile'] is Map) {
              final updatedProfile =
                  Map<String, dynamic>.from(message['profile']);
              if (updatedProfile['userId']?.toString() == currentUserId) {
                currentUserAvatar = updatedProfile['avatar']?.toString();
                if (playerColor == 'white') {
                  currentGameWhiteAvatar = currentUserAvatar;
                } else if (playerColor == 'black') {
                  currentGameBlackAvatar = currentUserAvatar;
                }
              }
              if (publicProfile != null) {
                publicProfile = {
                  ...publicProfile!,
                  'profile': updatedProfile,
                };
              }
            }
            final refreshedUserId = publicProfileUserId;
            if (refreshedUserId != null && refreshedUserId == currentUserId) {
              Navigator.of(context).maybePop();
              requestPublicProfile(refreshedUserId);
            }
            if (mounted) setState(() {});
            break;

          case 'opponent_connection':
            if (message['gameId']?.toString() == currentGameId) {
              opponentConnectionStatus =
                  message['status'] == 'connected'
                      ? 'Соперник снова в сети'
                      : 'Соперник отключился';
            }
            break;

          case 'draw_offer_declined':
            if (message['gameId']?.toString() == currentGameId) {
              errorMessage = 'Соперник отклонил предложение ничьей.';
            }
            break;

          case 'draw_offer_expired':
            if (message['gameId']?.toString() == currentGameId) {
              errorMessage = 'Предложение ничьей истекло после хода соперника.';
            }
            break;

          case 'account_deleted':
            isAuthenticated = false;
            currentUserId = null;
            currentUserNickname = null;
            currentUserAvatar = null;
            myGames = [];
            allGames = [];
            activeGameCount = 0;
            currentGameId = null;
            playerColor = null;
            channel?.sink.close();
            secureStorage.delete(key: 'dark_chess_session').ignore();
            authReady = true;
            authSubmitting = false;
            connectionStatus = 'Аккаунт удалён';
            sessionStatus = 'Аккаунт и связанные данные удалены.';
            errorMessage = '';
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Аккаунт и связанные данные удалены.')),
            );
            break;

          case 'password_changed':
            ScaffoldMessenger.of(context).showSnackBar(
              const SnackBar(content: Text('Пароль успешно изменён.')),
            );
            errorMessage = '';
            break;

          case 'error':
            if (message['action'] == 'move') {
              final rejectedGameId = message['gameId']?.toString();
              if (rejectedGameId == null ||
                  rejectedGameId != pendingMoveGameId ||
                  rejectedGameId != currentGameId) {
                break;
              }
              movePending = false;
              pendingMoveGameId = null;
              promotionPending = false;
              // Сервер отклонил ход: возвращаем последнюю подтверждённую позицию.
              board = copyBoard(liveBoard);
              visible = copyVisibility(liveVisible);
              shownTurn = currentTurn;
              shownWinner = winner;
              moveAnimation = null;
              errorMessage =
                  message['message']?.toString() ?? 'Сервер отклонил ход.';
            } else {
              errorMessage =
                  message['message']?.toString() ?? 'Ошибка сервера';
            }
            authSubmitting = false;
            if (!isAuthenticated) authReady = true;
            break;
        }
      }

      final shouldRefreshBoard =
          boardRefreshingMessageTypes.contains(messageType) ||
          (messageType == 'error' && message['action'] == 'move');

      if (isBackgroundLobbyUpdate) {
        processMessage();
      } else {
        setState(() {
          processMessage();
          if (shouldRefreshBoard) refreshBoardCells();
        });
      }

      if (messageType == 'my_games' ||
          messageType == 'auth_success' ||
          messageType == 'consent_required' ||
          messageType == 'account_deleted') {
        unawaited(_syncAppIconBadge());
      }

      if (message['type'] == 'my_games' && currentGameId != null) {
        final selectedStillExists = myGames.any(
          (game) => game['gameId']?.toString() == currentGameId,
        );

        if (selectedStillExists) {
          // Восстанавливаем именно ту партию, которая была открыта до обрыва.
          sendMessage({
            'type': 'select_game',
            'gameId': currentGameId,
          });
        } else {
          // Партия могла быть удалена сервером до восстановления соединения.
          setState(() {
            currentGameId = null;
            playerColor = null;
            winner = null;
            gameCompleted = false;
            gameIsActive = false;
            completionReason = null;
            drawOfferBy = null;
            opponentConnectionStatus = null;
            shownWinner = null;
            historyEntries = [];
            historyLength = 0;
            selectedPly = 0;
            isReviewing = false;
            movePending = false;
            clockDataReceived = false;
            clockIsRunning = false;
            selectedRow = null;
            selectedCol = null;
            highlightedSquares.clear();
            refreshBoardCells();
          });
        }
      }

      if (message['type'] == 'auth_required') {
        handleAuthRequired();
      }

      if (message['type'] == 'auth_success') {
        // После переподключения повторно регистрируем открытое окно общего чата.
        if (globalChatDialogOpen) {
          sendMessage({'type': 'join_global_chat'});
        }
        // Получаем приглашения, заявки и собственный никнейм для заголовка.
        sendMessage({'type': 'get_invitations'});
        sendMessage({'type': 'get_public_requests'});
        if (currentUserId != null && currentUserId!.isNotEmpty) {
          publicProfileUserId = currentUserId;
          openProfileAfterResponse = false;
          sendMessage({
            'type': 'get_profile',
            'userId': currentUserId,
          });
        }

        final token = message['token'];

        if (token is String && token.isNotEmpty) {
          setState(() {
            sessionStatus =
                'Сервер подтвердил аккаунт. Сохраняем токен...';
          });
          saveAuthToken(token);
        } else {
          setState(() {
            sessionStatus =
                'ОШИБКА: сервер не прислал токен сессии.';
          });
        }
      } else if (message['type'] == 'error' && !isAuthenticated) {
        final serverMessage =
            message['message']?.toString() ?? 'Неизвестная ошибка';

        setState(() {
          sessionStatus =
              'Автоматический вход не завершён: $serverMessage. '
              'Сохранённый токен оставлен.';
        });
      }

      if (shouldRequestHistory) {
        requestHistory();
      }
    } catch (error) {
      if (!mounted) return;

      setState(() {
        errorMessage = 'Ошибка обработки сообщения: $error';
      });
    }
  }

  List<List<dynamic>> copyBoard(List<List<dynamic>> source) {
    return source.map((row) {
      return row.map((piece) {
        if (piece == null) return null;
        return Map<String, dynamic>.from(piece as Map);
      }).toList();
    }).toList();
  }

  bool boardsEqual(List<List<dynamic>> first, List<List<dynamic>> second) {
    if (identical(first, second)) return true;
    if (first.length != second.length) return false;

    for (var row = 0; row < first.length; row++) {
      if (first[row].length != second[row].length) return false;

      for (var col = 0; col < first[row].length; col++) {
        final firstPiece = first[row][col];
        final secondPiece = second[row][col];

        if (identical(firstPiece, secondPiece)) continue;
        if (firstPiece == null || secondPiece == null) return false;

        if (firstPiece is Map && secondPiece is Map) {
          if (firstPiece.length != secondPiece.length) return false;
          for (final entry in firstPiece.entries) {
            if (!secondPiece.containsKey(entry.key) ||
                secondPiece[entry.key] != entry.value) {
              return false;
            }
          }
        } else if (firstPiece != secondPiece) {
          return false;
        }
      }
    }

    return true;
  }

  List<List<dynamic>>? buildOptimisticMoveBoard(
    List<List<dynamic>> source,
    int fromRow,
    int fromCol,
    int toRow,
    int toCol, {
    String? promotion,
  }) {
    if (fromRow < 0 || fromRow > 7 || fromCol < 0 || fromCol > 7 ||
        toRow < 0 || toRow > 7 || toCol < 0 || toCol > 7) {
      return null;
    }

    final movingPiece = source[fromRow][fromCol];
    if (movingPiece is! Map) return null;

    final next = copyBoard(source);
    final piece = Map<String, dynamic>.from(movingPiece);
    final pieceType = piece['type']?.toString();
    final pieceColor = piece['color']?.toString();

    // Взятие на проходе: убираем пешку, оказавшуюся рядом с целевой клеткой.
    if (pieceType == 'pawn' &&
        fromCol != toCol &&
        next[toRow][toCol] == null) {
      final adjacentPiece = next[fromRow][toCol];
      if (adjacentPiece is Map &&
          adjacentPiece['type'] == 'pawn' &&
          adjacentPiece['color'] != pieceColor) {
        next[fromRow][toCol] = null;
      }
    }

    next[fromRow][fromCol] = null;
    if (promotion != null && pieceType == 'pawn') {
      piece['type'] = promotion;
    }
    next[toRow][toCol] = piece;

    // При рокировке одновременно перемещаем ладью.
    if (pieceType == 'king' && fromRow == toRow &&
        (toCol - fromCol).abs() == 2) {
      final rookFromCol = toCol > fromCol ? 7 : 0;
      final rookToCol = toCol > fromCol ? toCol - 1 : toCol + 1;
      final rook = next[fromRow][rookFromCol];
      if (rook is Map && rook['type'] == 'rook' &&
          rook['color'] == pieceColor) {
        next[fromRow][rookFromCol] = null;
        next[fromRow][rookToCol] = Map<String, dynamic>.from(rook);
      }
    }

    return next;
  }

  List<List<bool>> copyVisibility(List<List<bool>> source) {
    return source.map((row) => List<bool>.from(row)).toList();
  }

  Map<String, dynamic>? findMoveAnimation(
    List<List<dynamic>> previous,
    List<List<dynamic>> next,
  ) {
    final sources = <(int, int, Map)>[];
    final destinations = <(int, int, Map)>[];

    bool samePiece(dynamic first, dynamic second) {
      if (first is! Map || second is! Map) return first == second;
      return first['color'] == second['color'] &&
          first['type'] == second['type'];
    }

    for (var row = 0; row < 8; row++) {
      for (var col = 0; col < 8; col++) {
        final before = previous[row][col];
        final after = next[row][col];

        if (before is Map && after == null) {
          sources.add((row, col, before));
        }

        if (after is Map && !samePiece(before, after)) {
          destinations.add((row, col, after));
        }
      }
    }

    if (sources.length != 1 || destinations.length != 1) return null;

    final source = sources.single;
    final destination = destinations.single;
    final movingPiece = source.$3;
    final arrivedPiece = destination.$3;

    if (movingPiece['color'] != arrivedPiece['color']) return null;

    final movingType = movingPiece['type']?.toString();
    final arrivedType = arrivedPiece['type']?.toString();
    if (movingType != arrivedType && movingType != 'pawn') return null;

    return {
      'id': ++moveAnimationSequence,
      'fromRow': source.$1,
      'fromCol': source.$2,
      'toRow': destination.$1,
      'toCol': destination.$2,
      'piece': Map<String, dynamic>.from(arrivedPiece),
    };
  }

  void showHistoryPosition(int ply) {
    if (historyEntries.isEmpty) return;

    final safePly = ply.clamp(0, historyEntries.length - 1);
    final entry = historyEntries[safePly];

    // Матрицы уже подготовлены при получении истории и дальше не меняются.
    board = entry['board'] as List<List<dynamic>>;
    // Финальная позиция завершённой партии всегда показывается без тумана.
    // При просмотре предыдущих ходов сохраняем историческую видимость.
    // После завершения партии туман снимается со всей истории,
    // а не только с последней позиции.
    visible = gameCompleted
        ? List.generate(8, (_) => List<bool>.filled(8, true))
        : entry['visible'] as List<List<bool>>;

    shownTurn = entry['currentTurn']?.toString() ?? 'white';
    shownWinner = entry['winner']?.toString();

    selectedPly = safePly;
    // Завершённая партия всегда остаётся в режиме просмотра истории,
    // в том числе когда выбрана её последняя позиция.
    isReviewing = gameCompleted || selectedPly < historyEntries.length - 1;

    selectedRow = null;
    selectedCol = null;
    highlightedSquares.clear();
    refreshBoardCells();
  }

  void goToStart() {
    if (historyEntries.isEmpty) return;
    setState(() => showHistoryPosition(0));
  }

  void goPrevious() {
    if (historyEntries.isEmpty || selectedPly <= 0) return;
    setState(() => showHistoryPosition(selectedPly - 1));
  }

  void goNext() {
    if (historyEntries.isEmpty ||
        selectedPly >= historyEntries.length - 1) {
      return;
    }
    setState(() => showHistoryPosition(selectedPly + 1));
  }

  void goToLive() {
    setState(() {
      isReviewing = false;
      selectedPly = latestPly;
      // Возвращаемся к подтверждённым матрицам без лишнего копирования.
      board = liveBoard;
      visible = liveVisible;
      shownTurn = currentTurn;
      shownWinner = winner;
      selectedRow = null;
      selectedCol = null;
      highlightedSquares.clear();
      errorMessage = '';
      refreshBoardCells();
    });
  }

  void requestPublicProfile(String userId) {
    if (!isAuthenticated || channel == null) return;

    publicProfileUserId = userId;
    openProfileAfterResponse = true;
    publicProfile = null;
    isLoadingPublicProfile = true;

    sendMessage({
      'type': 'get_profile',
      'userId': userId,
    });
  }

  void openMyProfile() {
    final userId = currentUserId;
    if (userId == null || userId.isEmpty) {
      setState(() {
        errorMessage = 'Не удалось определить ваш аккаунт.';
      });
      return;
    }

    requestPublicProfile(userId);
  }

  Future<void> showDeleteAccountDialog() async {
    final passwordController = TextEditingController();
    String dialogError = '';

    await showDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (context, updateDialog) => AlertDialog(
          backgroundColor: const Color(0xFF1B242E),
          title: const Text('Удаление аккаунта'),
          content: SizedBox(
            width: 360,
            child: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                const Text(
                  'Аккаунт, логин, пароль, никнейм, аватар, рейтинг и ваши сообщения будут удалены. '
                  'В завершённых партиях ваш никнейм будет заменён на «Удалённый пользователь», '
                  'чтобы сохранить историю соперника. Партии, в которых оба игрока уже сделали достаточно ходов, '
                  'будут завершены как сдача; остальные незавершённые партии будут удалены.',
                ),
                const SizedBox(height: 16),
                TextField(
                  controller: passwordController,
                  obscureText: true,
                  autofocus: true,
                  decoration: const InputDecoration(
                    labelText: 'Введите пароль для подтверждения',
                    border: OutlineInputBorder(),
                  ),
                  onSubmitted: (_) {
                    final password = passwordController.text;
                    if (password.isEmpty) {
                      updateDialog(() => dialogError = 'Введите пароль.');
                      return;
                    }
                    sendMessage({'type': 'delete_account', 'password': password});
                    Navigator.pop(dialogContext);
                  },
                ),
                if (dialogError.isNotEmpty) ...[
                  const SizedBox(height: 10),
                  Text(dialogError, style: const TextStyle(color: Colors.redAccent)),
                ],
              ],
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Отмена'),
            ),
            FilledButton(
              style: FilledButton.styleFrom(
                backgroundColor: Colors.red.shade800,
                foregroundColor: Colors.white,
              ),
              onPressed: () {
                final password = passwordController.text;
                if (password.isEmpty) {
                  updateDialog(() => dialogError = 'Введите пароль.');
                  return;
                }
                sendMessage({'type': 'delete_account', 'password': password});
                Navigator.pop(dialogContext);
              },
              child: const Text('Удалить аккаунт'),
            ),
          ],
        ),
      ),
    );
    passwordController.dispose();
  }

  Future<void> showChangePasswordDialog() async {
    final currentPasswordController = TextEditingController();
    final newPasswordController = TextEditingController();
    final confirmPasswordController = TextEditingController();
    String dialogError = '';
    bool submitting = false;

    await showDialog<void>(
      context: context,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, updateDialog) {
            void submit() {
              final currentPassword = currentPasswordController.text;
              final newPassword = newPasswordController.text;
              final confirmPassword = confirmPasswordController.text;

              if (currentPassword.isEmpty ||
                  newPassword.isEmpty ||
                  confirmPassword.isEmpty) {
                updateDialog(() {
                  dialogError = 'Заполните все поля.';
                });
                return;
              }
              if (newPassword.length < 8) {
                updateDialog(() {
                  dialogError = 'Новый пароль должен содержать не менее 8 символов.';
                });
                return;
              }
              if (newPassword != confirmPassword) {
                updateDialog(() {
                  dialogError = 'Новые пароли не совпадают.';
                });
                return;
              }
              if (currentPassword == newPassword) {
                updateDialog(() {
                  dialogError = 'Новый пароль должен отличаться от текущего.';
                });
                return;
              }

              updateDialog(() {
                submitting = true;
                dialogError = '';
              });
              sendMessage({
                'type': 'change_password',
                'currentPassword': currentPassword,
                'newPassword': newPassword,
              });
              Navigator.pop(dialogContext);
            }

            return AlertDialog(
              backgroundColor: const Color(0xFF1B242E),
              title: const Text('Смена пароля'),
              content: SizedBox(
                width: 360,
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    TextField(
                      controller: currentPasswordController,
                      obscureText: true,
                      autofocus: true,
                      decoration: const InputDecoration(
                        labelText: 'Текущий пароль',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: newPasswordController,
                      obscureText: true,
                      decoration: const InputDecoration(
                        labelText: 'Новый пароль',
                        hintText: 'Не менее 8 символов',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 12),
                    TextField(
                      controller: confirmPasswordController,
                      obscureText: true,
                      onSubmitted: (_) => submit(),
                      decoration: const InputDecoration(
                        labelText: 'Повторите новый пароль',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    if (dialogError.isNotEmpty) ...[
                      const SizedBox(height: 10),
                      Text(
                        dialogError,
                        style: const TextStyle(color: Colors.orangeAccent),
                      ),
                    ],
                  ],
                ),
              ),
              actions: [
                TextButton(
                  onPressed: submitting
                      ? null
                      : () => Navigator.pop(dialogContext),
                  child: const Text('Отмена'),
                ),
                SizedBox(
                  width: 160,
                  child: ElevatedButton(
                    onPressed: submitting ? null : submit,
                    child: const Text('Изменить пароль'),
                  ),
                ),
              ],
            );
          },
        );
      },
    );

    currentPasswordController.dispose();
    newPasswordController.dispose();
    confirmPasswordController.dispose();
  }

  void showPublicProfile() {
    if (publicProfile == null) return;

    final profile = Map<String, dynamic>.from(
      publicProfile!['profile'] ?? {},
    );

    final statistics = Map<String, dynamic>.from(
      publicProfile!['statistics'] ?? {},
    );

    final nicknameHistory =
        (profile['nicknameHistory'] as List?) ?? [];

    final ratingHistory =
        (statistics['ratingHistory'] as List?) ?? [];

    String formatDate(dynamic value) {
      if (value == null) return 'Не указана';

      final date = DateTime.tryParse(value.toString());
      if (date == null) return 'Не указана';

      final local = date.toLocal();

      return '${local.day.toString().padLeft(2, '0')}.'
          '${local.month.toString().padLeft(2, '0')}.'
          '${local.year}';
    }

    Widget buildModeStats(String title, String mode) {
      final rawStats = statistics[mode];
      final stats = rawStats is Map
          ? Map<String, dynamic>.from(rawStats)
          : <String, dynamic>{};

      final history = ratingHistory.where((item) {
        return item is Map && item['mode']?.toString() == mode;
      }).toList();

      Widget statistic(String label, dynamic value) {
        return Column(
          children: [
            Text(
              value?.toString() ?? '0',
              style: const TextStyle(
                fontSize: 20,
                fontWeight: FontWeight.bold,
              ),
            ),
            Text(
              label,
              style: const TextStyle(
                fontSize: 12,
                color: Colors.white70,
              ),
            ),
          ],
        );
      }

      return Card(
        color: const Color(0xFF263440),
        child: Padding(
          padding: const EdgeInsets.all(14),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.center,
                children: [
                  Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      Row(
                        mainAxisSize: MainAxisSize.min,
                        children: [
                          buildGameModeIcon(mode, iconSize: 20),
                          const SizedBox(width: 8),
                          Text(
                            title,
                            style: const TextStyle(
                              fontSize: 16,
                              fontWeight: FontWeight.bold,
                            ),
                          ),
                        ],
                      ),
                      const SizedBox(height: 2),
                      Text(
                        '${stats['rating'] ?? 1200}',
                        style: const TextStyle(
                          fontSize: 30,
                          fontWeight: FontWeight.bold,
                          color: Color(0xFF55C6A9),
                        ),
                      ),
                    ],
                  ),
                  const SizedBox(width: 12),
                  Expanded(
                    child: Row(
                      mainAxisAlignment: MainAxisAlignment.spaceAround,
                      children: [
                        statistic('Сыграно', stats['played']),
                        statistic('Победы', stats['wins']),
                        statistic('Поражения', stats['losses']),
                        statistic('Ничьи', stats['draws']),
                      ],
                    ),
                  ),
                ],
              ),
              const SizedBox(height: 14),
              if (history.isEmpty)
                const Text(
                  'Завершённых партий пока нет.',
                  style: TextStyle(color: Colors.white60),
                )
              else
                Builder(
                  builder: (context) {
                    final ordered = history
                        .map((item) => Map<String, dynamic>.from(item as Map))
                        .toList()
                      ..sort((a, b) {
                        // Сначала завершённые раньше партии; старые записи
                        // без completedAt сортируем по прежнему playedAt.
                        final dateA = a['completedAt'] ?? a['playedAt'];
                        final dateB = b['completedAt'] ?? b['playedAt'];
                        final da = DateTime.tryParse(dateA?.toString() ?? '') ??
                            DateTime.fromMillisecondsSinceEpoch(0);
                        final db = DateTime.tryParse(dateB?.toString() ?? '') ??
                            DateTime.fromMillisecondsSinceEpoch(0);
                        return da.compareTo(db);
                      });
                    final changes = ordered
                        .map((item) =>
                            (item['change'] as num?)?.toDouble() ?? 0.0)
                        .toList();
                    final ratings = ordered
                        .map((item) =>
                            (item['ratingAfter'] as num?)?.toDouble() ?? 1200.0)
                        .toList();
                    final lowestRating = ratings.reduce((a, b) => a < b ? a : b);
                    final highestRating = ratings.reduce((a, b) => a > b ? a : b);
                    final axisMin = lowestRating - 50;
                    final axisMax = highestRating + 50;
                    const axisWidth = 46.0;
                    const barWidth = 12.0;
                    const barGap = 8.0;
                    const chartHeight = 190.0;
                    const baselineFromBottom = 22.0;
                    const plotTop = 14.0;
                    const maxBarHeight =
                        chartHeight - plotTop - baselineFromBottom - 8.0;
                    final ratingRange = axisMax - axisMin;
                    final plotWidth =
                        (changes.length * (barWidth + barGap) + barGap)
                            .toDouble()
                            .clamp(274.0, double.infinity)
                            .toDouble();
                    final chartWidth = axisWidth + plotWidth;
                    String completedDate(Map<String, dynamic> item) {
                      final raw = item['completedAt'] ?? item['playedAt'];
                      final date = DateTime.tryParse(raw?.toString() ?? '');
                      if (date == null) return 'Дата не указана';
                      final local = date.toLocal();
                      return '${local.day.toString().padLeft(2, '0')}.${local.month.toString().padLeft(2, '0')}.${local.year} '
                          '${local.hour.toString().padLeft(2, '0')}:${local.minute.toString().padLeft(2, '0')}';
                    }

                    return SizedBox(
                      height: chartHeight,
                      width: double.infinity,
                      child: SingleChildScrollView(
                        scrollDirection: Axis.horizontal,
                        child: SizedBox(
                          width: chartWidth,
                          height: chartHeight,
                          child: Stack(
                            children: [
                              Positioned(
                                left: axisWidth - 1,
                                top: plotTop,
                                bottom: baselineFromBottom - 0.5,
                                child: Container(
                                  width: 1,
                                  color: const Color(0xFF9AA4AD),
                                ),
                              ),
                              ...(() {
                                final firstTick =
                                    (axisMin / 100).ceil() * 100;
                                final lastTick =
                                    (axisMax / 100).floor() * 100;
                                final tickCount =
                                    ((lastTick - firstTick) / 100).floor() + 1;
                                return List.generate(tickCount, (tickIndex) {
                                  final value = firstTick + tickIndex * 100;
                                  final y = plotTop +
                                      ((axisMax - value) / ratingRange) *
                                          maxBarHeight;
                                  return Positioned(
                                    left: 0,
                                    top: y - 9,
                                    width: axisWidth - 7,
                                    child: Text(
                                      value.toStringAsFixed(0),
                                      textAlign: TextAlign.right,
                                      style: const TextStyle(
                                        fontSize: 11,
                                        color: Color(0xFF9DD7E8),
                                      ),
                                    ),
                                  );
                                });
                              })(),
                              Positioned(
                                left: axisWidth,
                                right: 0,
                                bottom: baselineFromBottom - 0.5,
                                child: Container(
                                  height: 1,
                                  color: const Color(0xFF71808B),
                                ),
                              ),
                              Positioned(
                                left: axisWidth + barGap / 2,
                                right: barGap / 2,
                                top: plotTop,
                                bottom: baselineFromBottom,
                                child: Row(
                                  crossAxisAlignment: CrossAxisAlignment.stretch,
                                  children: List.generate(ordered.length, (index) {
                                    final item = ordered[index];
                                    final change = changes[index];
                                    final rating = ratings[index];
                                    final barHeight = ((rating - axisMin) /
                                            ratingRange *
                                            maxBarHeight)
                                        .clamp(2.0, maxBarHeight)
                                        .toDouble();
                                    final color = change > 0
                                        ? const Color(0xFF35C878)
                                        : change < 0
                                            ? const Color(0xFFE05B5B)
                                            : const Color(0xFF9AA4AD);
                                    final signedChange = change > 0
                                        ? '+${change.toStringAsFixed(0)}'
                                        : change.toStringAsFixed(0);
                                    final ratingAfter =
                                        (item['ratingAfter'] as num?)?.toStringAsFixed(0) ??
                                            '—';
                                    final opponent = (item['opponentNickname'] ??
                                            item['opponent'] ??
                                            item['opponentName'] ??
                                            'Неизвестен')
                                        .toString();
                                    final tooltip = [
                                      'Рейтинг: $ratingAfter',
                                      'Очки: $signedChange',
                                      'Противник: $opponent',
                                      completedDate(item),
                                    ].join('\n');
                                    final gameId =
                                        item['gameId']?.toString() ?? '';
                                    return SizedBox(
                                      width: barWidth + barGap,
                                      child: Align(
                                        alignment: Alignment.bottomCenter,
                                        child: Tooltip(
                                          message: tooltip,
                                          waitDuration:
                                              const Duration(milliseconds: 250),
                                          showDuration:
                                              const Duration(seconds: 5),
                                          preferBelow: false,
                                          child: InkWell(
                                            mouseCursor: SystemMouseCursors.click,
                                            onTap: gameId.isEmpty
                                                ? null
                                                : () {
                                                    Navigator.of(context).pop();
                                                    selectGame(gameId);
                                                  },
                                            child: Container(
                                              width: barWidth,
                                              height: barHeight,
                                              decoration: BoxDecoration(
                                                color: color,
                                                borderRadius:
                                                    BorderRadius.circular(2),
                                              ),
                                            ),
                                          ),
                                        ),
                                      ),
                                    );
                                  }),
                                ),
                              ),
                            ],
                          ),
                        ),
                      ),
                    );
                  },
                ),

            ],
          ),
        ),
      );
    }

    showDialog(
      context: context,
      builder: (dialogContext) {
        return DefaultTabController(
          length: 2,
          child: AlertDialog(
            backgroundColor: const Color(0xFF1B242E),
            insetPadding: EdgeInsets.zero,
            titlePadding: const EdgeInsets.fromLTRB(12, 12, 8, 0),
            contentPadding: const EdgeInsets.fromLTRB(12, 0, 12, 12),
            constraints: BoxConstraints.tight(
              MediaQuery.sizeOf(dialogContext),
            ),
            title: Builder(
              builder: (titleContext) {
                final tabController =
                    DefaultTabController.of(titleContext);
                return AnimatedBuilder(
                  animation: tabController,
                  builder: (context, child) {
                    return Row(
                      children: [
                        InkWell(
                          onTap: publicProfileUserId == currentUserId
                              ? showAvatarPicker
                              : null,
                          customBorder: const CircleBorder(),
                          child: CircleAvatar(
                            radius: 24,
                            backgroundColor: const Color(0xFF285D52),
                            backgroundImage: avatarImageProvider(
                              profile['avatar']?.toString(),
                            ),
                            child: avatarImageProvider(
                                      profile['avatar']?.toString(),
                                    ) ==
                                    null
                                ? Icon(
                                    avatarPresetIcon(
                                      profile['avatar']?.toString(),
                                    ),
                                    color: Colors.white,
                                  )
                                : null,
                          ),
                        ),
                        const SizedBox(width: 12),
                        Flexible(
                          child: Text(
                            profile['nickname']?.toString() ?? 'Игрок',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                        if (publicProfileUserId != currentUserId)
                          IconButton(
                            constraints: const BoxConstraints.tightFor(
                              width: 48,
                              height: 48,
                            ),
                            padding: EdgeInsets.zero,
                            tooltip: 'Пригласить в партию',
                            icon: const Icon(
                              Icons.sports_esports,
                              color: Color(0xFF55C6A9),
                            ),
                            onPressed: () {
                              Navigator.pop(dialogContext);
                              showInvitationDialog();
                            },
                          ),
                        IconButton(
                          constraints: const BoxConstraints.tightFor(
                            width: 48,
                            height: 48,
                          ),
                          padding: EdgeInsets.zero,
                          tooltip: 'Статистика',
                          onPressed: () => tabController.animateTo(0),
                          icon: Icon(
                            Icons.bar_chart,
                            size: 25,
                            color: tabController.index == 0
                                ? const Color(0xFF55C6A9)
                                : Colors.white70,
                          ),
                        ),
                        IconButton(
                          constraints: const BoxConstraints.tightFor(
                            width: 48,
                            height: 48,
                          ),
                          padding: EdgeInsets.zero,
                          tooltip: 'Дополнительно',
                          onPressed: () => tabController.animateTo(1),
                          icon: Icon(
                            Icons.settings,
                            size: 24,
                            color: tabController.index == 1
                                ? const Color(0xFF55C6A9)
                                : Colors.white70,
                          ),
                        ),
                        IconButton(
                          constraints: const BoxConstraints.tightFor(
                            width: 48,
                            height: 48,
                          ),
                          padding: EdgeInsets.zero,
                          tooltip: 'Закрыть профиль',
                          onPressed: () => Navigator.pop(dialogContext),
                          icon: const Icon(
                            Icons.close,
                            size: 25,
                            color: Colors.white70,
                          ),
                        ),
                      ],
                    );
                  },
                );
              },
            ),
            content: SizedBox(
              width: MediaQuery.sizeOf(dialogContext).width - 48,
              height: MediaQuery.sizeOf(dialogContext).height - 120,
              child: Column(
                children: [
                  Expanded(
                    child: TabBarView(
                      children: [
                        SingleChildScrollView(
                          child: Column(
                            children: [
                              buildModeStats('Блиц', 'blitz'),
                              buildModeStats(
                                'Заочные',
                                'correspondence',
                              ),
                            ],
                          ),
                        ),
                        SingleChildScrollView(
                          child: Column(
                            crossAxisAlignment: CrossAxisAlignment.start,
                            children: [
                              const Text(
                                'Информация об игроке',
                                style: TextStyle(
                                  fontSize: 18,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              const SizedBox(height: 14),
                              Text(
                                'Никнейм: '
                                '${profile['nickname'] ?? 'Не указан'}',
                              ),
                              const SizedBox(height: 10),
                              Text(
                                'Дата регистрации: '
                                '${formatDate(profile['createdAt'])}',
                              ),
                              if (publicProfileUserId == currentUserId) ...[
                                StatefulBuilder(
                                  builder: (context, updateNotificationSetting) {
                                    return SwitchListTile(
                                      contentPadding: EdgeInsets.zero,
                                      title: const Text('Включить уведомления'),
                                      subtitle: const Text(
                                        'Сообщать, когда соперник сделал ход в партии.',
                                      ),
                                      value: profile['notificationsEnabled'] == true,
                                      activeThumbColor: const Color(0xFF55C6A9),
                                      onChanged: (enabled) async {
                                        final messenger = ScaffoldMessenger.of(context);
                                        if (enabled &&
                                            !kIsWeb &&
                                            defaultTargetPlatform == TargetPlatform.android) {
                                          try {
                                            final granted = await _appBadgeChannel
                                                .invokeMethod<bool>('requestPermission');
                                            if (granted != true) {
                                              if (mounted) {
                                                messenger.showSnackBar(
                                                  const SnackBar(
                                                    content: Text(
                                                      'Разрешите уведомления в настройках Android.',
                                                    ),
                                                  ),
                                                );
                                              }
                                              return;
                                            }
                                          } catch (error) {
                                            debugPrint('Не удалось запросить разрешение на уведомления: $error');
                                            return;
                                          }
                                        }
                                        updateNotificationSetting(() {
                                          profile['notificationsEnabled'] = enabled;
                                        });
                                        currentUserNotificationsEnabled = enabled;
                                        sendMessage({
                                          'type': 'set_notification_settings',
                                          'enabled': enabled,
                                        });
                                        if (enabled) {
                                          unawaited(_refreshPushToken());
                                        } else {
                                          final token = _pushToken;
                                          if (token != null && token.isNotEmpty) {
                                            sendMessage({
                                              'type': 'unregister_push_token',
                                              'token': token,
                                            });
                                          }
                                        }
                                      },
                                    );
                                  },
                                ),
                                const SizedBox(height: 12),
                                SizedBox(
                                  width: double.infinity,
                                  child: ElevatedButton.icon(
                                    onPressed: showChangePasswordDialog,
                                    icon: const Icon(Icons.lock_reset),
                                    label: const Text('Сменить пароль'),
                                    style: ElevatedButton.styleFrom(
                                      backgroundColor: const Color(0xFF285D52),
                                      foregroundColor: Colors.white,
                                      padding: const EdgeInsets.symmetric(vertical: 13),
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 12),
                                SizedBox(
                                  width: double.infinity,
                                  child: OutlinedButton.icon(
                                    onPressed: () => showLegalDocument(
                                      'Пользовательское соглашение',
                                      'assets/legal/terms_of_use.txt',
                                    ),
                                    icon: const Icon(Icons.description_outlined),
                                    label: const Text('Пользовательское соглашение'),
                                    style: OutlinedButton.styleFrom(
                                      foregroundColor: Colors.white,
                                      padding: const EdgeInsets.symmetric(vertical: 13),
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 8),
                                SizedBox(
                                  width: double.infinity,
                                  child: OutlinedButton.icon(
                                    onPressed: () => showLegalDocument(
                                      'Политика конфиденциальности',
                                      'assets/legal/privacy_policy.txt',
                                    ),
                                    icon: const Icon(Icons.privacy_tip_outlined),
                                    label: const Text('Политика конфиденциальности'),
                                    style: OutlinedButton.styleFrom(
                                      foregroundColor: Colors.white,
                                      padding: const EdgeInsets.symmetric(vertical: 13),
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 8),
                                SizedBox(
                                  width: double.infinity,
                                  child: OutlinedButton.icon(
                                    onPressed: () => showLegalDocument(
                                      'Согласие на обработку персональных данных',
                                      'assets/legal/personal_data_consent.txt',
                                    ),
                                    icon: const Icon(Icons.fact_check_outlined),
                                    label: const Text('Согласие на обработку ПД'),
                                    style: OutlinedButton.styleFrom(
                                      foregroundColor: Colors.white,
                                      padding: const EdgeInsets.symmetric(vertical: 13),
                                    ),
                                  ),
                                ),
                                const SizedBox(height: 12),
                                SizedBox(
                                  width: double.infinity,
                                  child: OutlinedButton.icon(
                                    onPressed: showDeleteAccountDialog,
                                    icon: const Icon(Icons.delete_forever),
                                    label: const Text('Удалить аккаунт'),
                                    style: OutlinedButton.styleFrom(
                                      foregroundColor: Colors.redAccent,
                                      side: const BorderSide(color: Colors.redAccent),
                                      padding: const EdgeInsets.symmetric(vertical: 13),
                                    ),
                                  ),
                                ),
                              ],
                              const SizedBox(height: 22),
                              const Text(
                                'История смены никнейма',
                                style: TextStyle(
                                  fontSize: 17,
                                  fontWeight: FontWeight.bold,
                                ),
                              ),
                              const SizedBox(height: 10),
                              if (nicknameHistory.isEmpty)
                                const Text(
                                  'Никнейм ещё не менялся.',
                                  style: TextStyle(color: Colors.white60),
                                )
                              else
                                ...nicknameHistory.map((item) {
                                  final change =
                                      Map<String, dynamic>.from(item);

                                  return ListTile(
                                    contentPadding: EdgeInsets.zero,
                                    title: Text(
                                      '${change['oldNickname']} → '
                                      '${change['newNickname']}',
                                    ),
                                    subtitle: Text(
                                      formatDate(change['changedAt']),
                                    ),
                                  );
                                }),
                            ],
                          ),
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
         ),
        );
      },
    );
  }

  List<Map<String, dynamic>> get incomingInvitations {
    return invitations.where((invitation) {
      return invitation['toUserId']?.toString() == currentUserId &&
          invitation['status'] == 'pending';
    }).toList();
  }

  int get activeRequestCount =>
      incomingInvitations.length + publicRequests.length;

  String describeRequest(Map<String, dynamic> request) {
    final duration = request['duration']?.toString() ?? '?';
    return request['mode']?.toString() == 'blitz'
        ? '$duration мин каждому'
        : '$duration дн. на ход';
  }

  Widget buildRequestModeDescription(
    Map<String, dynamic> request, {
    Color textColor = Colors.white70,
  }) {
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        buildGameModeIcon(request['mode']?.toString(), iconSize: 16),
        const SizedBox(width: 6),
        Text(
          describeRequest(request),
          style: TextStyle(color: textColor, fontSize: 12),
        ),
      ],
    );
  }

  Future<bool> ensureGameCreationAllowed() async {
    if (activeGameCount < 3) return true;
    if (!mounted) return false;

    final shouldWatchAd = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: const Color(0xFF1B242E),
        title: const Text('Ещё одна партия'),
        content: const Text(
          'У вас уже 3 активные партии. Чтобы добавить следующую, '
          'посмотрите короткую рекламу.',
        ),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Не сейчас'),
          ),
          ElevatedButton(
            onPressed: () => Navigator.pop(dialogContext, true),
            style: ElevatedButton.styleFrom(
              backgroundColor: const Color(0xFF285D52),
              foregroundColor: Colors.white,
            ),
            child: const Text('Посмотреть'),
          ),
        ],
      ),
    );

    if (!mounted || shouldWatchAd != true) return false;

    if (!adService.isEnabled) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text('Реклама сейчас недоступна. Попробуйте позже.'),
        ),
      );
      return false;
    }

    bool rewarded = false;
    try {
      rewarded = await adService.showRewardedAd();
    } catch (_) {
      rewarded = false;
    }

    if (!mounted) return false;

    if (!rewarded) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(
          content: Text(
            'Реклама не была просмотрена до конца. Новая игра не создана.',
          ),
        ),
      );
      return false;
    }

    return true;
  }

  Future<void> respondToIncomingInvitation(
    Map<String, dynamic> invitation,
    bool accept,
  ) async {
    final invitationId = invitation['id']?.toString();
    if (invitationId == null || invitationId.isEmpty) return;

    if (accept && !await ensureGameCreationAllowed()) return;

    sendMessage({
      'type': 'respond_invitation',
      'invitationId': invitationId,
      'accept': accept,
      'adRewarded': accept && activeGameCount >= 3,
    });
  }

  Future<void> joinOpenRequest(Map<String, dynamic> request) async {
    final requestId = request['id']?.toString();
    if (requestId == null || requestId.isEmpty) return;
    if (!await ensureGameCreationAllowed()) return;

    sendMessage({
      'type': 'join_public_request',
      'requestId': requestId,
      'adRewarded': activeGameCount >= 3,
    });
  }

  void cancelOwnRequest(Map<String, dynamic> request) {
    final requestId = request['id']?.toString();
    if (requestId == null || requestId.isEmpty) return;
    sendMessage({
      'type': 'cancel_public_request',
      'requestId': requestId,
    });
  }

  void showPublicRequestDialog() {
    if (!isAuthenticated) return;

    String selectedMode = 'blitz';
    int selectedDuration = 5;

    showDialog(
      context: context,
      useSafeArea: false,
      barrierDismissible: false,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, updateDialog) {
            final durations = selectedMode == 'blitz'
                ? [5, 10, 15]
                : [1, 3, 5, 10, 15, 30];

            return Scaffold(
              backgroundColor: const Color(0xFF10151D),
              body: SafeArea(
                child: Column(
                  children: [
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.symmetric(
                        horizontal: 12,
                        vertical: 8,
                      ),
                      decoration: const BoxDecoration(
                        color: Color(0xFF1B242E),
                        border: Border(
                          bottom: BorderSide(color: Color(0xFF344650)),
                        ),
                      ),
                      child: Row(
                        children: [
                          const Expanded(
                            child: Text(
                              'Новая заявка',
                              style: TextStyle(
                                fontSize: 20,
                                fontWeight: FontWeight.bold,
                              ),
                            ),
                          ),
                          IconButton(
                            tooltip: 'Закрыть',
                            onPressed: () => Navigator.pop(dialogContext),
                            icon: const Icon(Icons.close, size: 28),
                          ),
                        ],
                      ),
                    ),
                    Expanded(
                      child: SingleChildScrollView(
                        padding: const EdgeInsets.fromLTRB(20, 24, 20, 28),
                        child: Center(
                          child: ConstrainedBox(
                            constraints: const BoxConstraints(maxWidth: 560),
                            child: Column(
                              crossAxisAlignment: CrossAxisAlignment.stretch,
                              children: [
                                const Text(
                                  'Режим партии',
                                  style: TextStyle(
                                    fontSize: 17,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                const SizedBox(height: 12),
                                LayoutBuilder(
                                  builder: (context, constraints) {
                                    final buttonWidth =
                                        (constraints.maxWidth - 12) / 2;
                                    return Wrap(
                                      spacing: 12,
                                      runSpacing: 12,
                                      children: [
                                        SizedBox(
                                          width: buttonWidth,
                                          height: 72,
                                          child: OutlinedButton.icon(
                                            onPressed: () => updateDialog(() {
                                              selectedMode = 'blitz';
                                              selectedDuration = 5;
                                            }),
                                            icon: buildGameModeIcon(
                                              'blitz',
                                              iconSize: 30,
                                            ),
                                            label: const Text('Блиц'),
                                            style: OutlinedButton.styleFrom(
                                              backgroundColor:
                                                  selectedMode == 'blitz'
                                                      ? const Color(0xFF285D52)
                                                      : Colors.transparent,
                                              foregroundColor: Colors.white,
                                              side: const BorderSide(
                                                color: Color(0xFF55C6A9),
                                              ),
                                            ),
                                          ),
                                        ),
                                        SizedBox(
                                          width: buttonWidth,
                                          height: 72,
                                          child: OutlinedButton.icon(
                                            onPressed: () => updateDialog(() {
                                              selectedMode = 'correspondence';
                                              selectedDuration = 1;
                                            }),
                                            icon: buildGameModeIcon(
                                              'correspondence',
                                              iconSize: 30,
                                            ),
                                            label: const Text('Заочные'),
                                            style: OutlinedButton.styleFrom(
                                              backgroundColor:
                                                  selectedMode == 'correspondence'
                                                      ? const Color(0xFF285D52)
                                                      : Colors.transparent,
                                              foregroundColor: Colors.white,
                                              side: const BorderSide(
                                                color: Color(0xFF55C6A9),
                                              ),
                                            ),
                                          ),
                                        ),
                                      ],
                                    );
                                  },
                                ),
                                const SizedBox(height: 32),
                                Text(
                                  selectedMode == 'blitz'
                                      ? 'Минут на партию каждому'
                                      : 'Дней на каждый ход',
                                  style: const TextStyle(
                                    fontSize: 17,
                                    fontWeight: FontWeight.w600,
                                  ),
                                ),
                                const SizedBox(height: 12),
                                Wrap(
                                  spacing: 12,
                                  runSpacing: 12,
                                  children: durations.map((duration) {
                                    final isSelected =
                                        selectedDuration == duration;
                                    return SizedBox(
                                      width: 76,
                                      height: 72,
                                      child: OutlinedButton(
                                        onPressed: () => updateDialog(
                                          () => selectedDuration = duration,
                                        ),
                                        style: OutlinedButton.styleFrom(
                                          backgroundColor: isSelected
                                              ? const Color(0xFF285D52)
                                              : Colors.transparent,
                                          foregroundColor: Colors.white,
                                          side: const BorderSide(
                                            color: Color(0xFF55C6A9),
                                          ),
                                          textStyle: const TextStyle(
                                            fontSize: 20,
                                            fontWeight: FontWeight.bold,
                                          ),
                                        ),
                                        child: Text('$duration'),
                                      ),
                                    );
                                  }).toList(),
                                ),
                              ],
                            ),
                          ),
                        ),
                      ),
                    ),
                    Container(
                      width: double.infinity,
                      padding: const EdgeInsets.fromLTRB(20, 12, 20, 16),
                      decoration: const BoxDecoration(
                        color: Color(0xFF1B242E),
                        border: Border(
                          top: BorderSide(color: Color(0xFF344650)),
                        ),
                      ),
                      child: Center(
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 560),
                          child: SizedBox(
                            width: double.infinity,
                            height: 64,
                            child: ElevatedButton.icon(
                              onPressed: () async {
                                if (!await ensureGameCreationAllowed()) return;
                                sendMessage({
                                  'type': 'create_public_request',
                                  'mode': selectedMode,
                                  'duration': selectedDuration,
                                  'adRewarded': activeGameCount >= 3,
                                });
                                if (dialogContext.mounted) {
                                  Navigator.pop(dialogContext);
                                }
                              },
                              icon: const Icon(Icons.add, size: 28),
                              label: const Text(
                                'Создать заявку',
                                style: TextStyle(fontSize: 17),
                              ),
                              style: ElevatedButton.styleFrom(
                                backgroundColor: const Color(0xFF285D52),
                                foregroundColor: Colors.white,
                              ),
                            ),
                          ),
                        ),
                      ),
                    ),
                  ],
                ),
              ),
            );
          },
        );
      },
    );
  }

  Widget buildRequestsSection(double width) {
    final incoming = incomingInvitations;

    Widget heading(String text) {
      return Padding(
        padding: const EdgeInsets.only(top: 12, bottom: 5),
        child: Text(
          text,
          style: const TextStyle(
            color: Color(0xFF55C6A9),
            fontWeight: FontWeight.bold,
            fontSize: 13,
          ),
        ),
      );
    }

    return Container(
      width: width,
      padding: const EdgeInsets.all(14),
      decoration: BoxDecoration(
        color: const Color(0xFF1C2933),
        borderRadius: BorderRadius.circular(10),
        border: Border.all(color: const Color(0xFF344650)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              const Expanded(
                child: Text(
                  'ЗАЯВКИ НА ИГРУ',
                  style: TextStyle(
                    fontWeight: FontWeight.bold,
                    letterSpacing: 1.2,
                  ),
                ),
              ),
              Text(
                '($activeRequestCount)',
                style: const TextStyle(
                  color: Color(0xFF55C6A9),
                  fontWeight: FontWeight.bold,
                ),
              ),
              IconButton(
                tooltip: 'Обновить заявки',
                onPressed: () {
                  sendMessage({'type': 'get_invitations'});
                  sendMessage({'type': 'get_public_requests'});
                },
                icon: const Icon(Icons.refresh),
              ),
            ],
          ),
          if (incoming.isNotEmpty) ...[
            heading('ЛИЧНЫЕ ПРИГЛАШЕНИЯ'),
            ...incoming.map((invitation) {
              return Card(
                clipBehavior: Clip.antiAlias,
                margin: const EdgeInsets.symmetric(vertical: 4),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                  side: const BorderSide(
                    color: Color(0xFF55C6A9),
                    width: 1.4,
                  ),
                ),
                color: const Color(0xFF263B3B),
                child: ListTile(
                  titleAlignment: ListTileTitleAlignment.center,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 10),
                  leading: buildAvatar(invitation['fromAvatar']?.toString(), radius: 20),
                  title: Text(
                    invitation['fromNickname']?.toString() ?? 'Игрок',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  subtitle: buildRequestModeDescription(invitation),
                  trailing: Wrap(
                    spacing: 0,
                    children: [
                      IconButton(
                        tooltip: 'Отклонить',
                        onPressed: () => respondToIncomingInvitation(
                          invitation,
                          false,
                        ),
                        icon: const Icon(Icons.close, color: Colors.redAccent),
                      ),
                      IconButton(
                        tooltip: 'Принять',
                        onPressed: () => respondToIncomingInvitation(
                          invitation,
                          true,
                        ),
                        icon: const Icon(
                          Icons.check_circle,
                          color: Color(0xFF55C6A9),
                        ),
                      ),
                    ],
                  ),
                ),
              );
            }),
          ],
          if (publicRequests.isNotEmpty) ...[
            heading('ОТКРЫТЫЕ ЗАЯВКИ ДРУГИХ ИГРОКОВ'),
            ...publicRequests.map((request) {
              return Card(
                clipBehavior: Clip.antiAlias,
                margin: const EdgeInsets.symmetric(vertical: 4),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                  side: const BorderSide(color: Color(0xFF526C70)),
                ),
                color: const Color(0xFF263440),
                child: ListTile(
                  titleAlignment: ListTileTitleAlignment.center,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 10),
                  leading: buildAvatar(request['fromAvatar']?.toString(), radius: 20, backgroundColor: const Color(0xFF344650), iconColor: const Color(0xFFB7C7C4)),
                  title: Text(
                    request['fromNickname']?.toString() ?? 'Игрок',
                    style: const TextStyle(fontWeight: FontWeight.bold),
                  ),
                  subtitle: buildRequestModeDescription(request),
                  trailing: ValueListenableBuilder<int>(
                    valueListenable: requestUiTick,
                    builder: (context, _, child) {
                      return ElevatedButton(
                        onPressed: requestRemainingMs(request) > 0
                            ? () => joinOpenRequest(request)
                            : null,
                        child: child,
                      );
                    },
                    child: const Text('Играть'),
                  ),
                ),
              );
            }),
          ],
          if (myPublicRequests.isNotEmpty) ...[
            heading('ВАШИ ЗАЯВКИ'),
            ...myPublicRequests.map((request) {
              return Card(
                margin: const EdgeInsets.symmetric(vertical: 4),
                shape: RoundedRectangleBorder(
                  borderRadius: BorderRadius.circular(10),
                  side: const BorderSide(color: Color(0xFF46515A)),
                ),
                color: const Color(0xFF202830),
                child: ListTile(
                  titleAlignment: ListTileTitleAlignment.center,
                  contentPadding: const EdgeInsets.symmetric(horizontal: 10),
                  leading: buildAvatar(
                    currentUserAvatar,
                    radius: 20,
                    backgroundColor: const Color(0xFF303A43),
                    iconColor: Colors.white38,
                  ),
                  title: buildRequestModeDescription(
                    request,
                    textColor: Colors.white38,
                  ),
                  trailing: IconButton(
                    tooltip: 'Отменить заявку',
                    onPressed: () => cancelOwnRequest(request),
                    icon: const Icon(Icons.close, color: Colors.white70),
                  ),
                ),
              );
            }),
          ],
          const SizedBox(height: 8),
          SizedBox(
            height: 64,
            width: double.infinity,
            child: OutlinedButton.icon(
              onPressed: showPublicRequestDialog,
              icon: const Icon(Icons.add, size: 32),
              label: const Text('Новая заявка'),
              style: OutlinedButton.styleFrom(
                minimumSize: const Size.fromHeight(64),
                foregroundColor: Colors.white,
                side: const BorderSide(color: Color(0xFF55C6A9)),
              ),
            ),
          ),
        ],
      ),
    );
  }

void showInvitationDialog() {
  if (publicProfileUserId == null || !isAuthenticated) return;

  String selectedMode = 'blitz';
  int selectedDuration = 5;

  showDialog(
    context: context,
    builder: (dialogContext) {
      return StatefulBuilder(
        builder: (context, updateDialog) {
          final durations = selectedMode == 'blitz'
              ? [5, 10, 15]
              : [1, 3, 5, 10, 15, 30];

          return AlertDialog(
            backgroundColor: const Color(0xFF1B242E),
            title: const Text('Приглашение в партию'),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              children: [
                const Align(
                  alignment: Alignment.centerLeft,
                  child: Text('Режим партии'),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: [
                    ChoiceChip(
                      label: const Text('Блиц'),
                      selected: selectedMode == 'blitz',
                      selectedColor: const Color(0xFF285D52),
                      onSelected: (_) => updateDialog(() {
                        selectedMode = 'blitz';
                        selectedDuration = 5;
                      }),
                    ),
                    ChoiceChip(
                      label: const Text('Заочная партия'),
                      selected: selectedMode == 'correspondence',
                      selectedColor: const Color(0xFF285D52),
                      onSelected: (_) => updateDialog(() {
                        selectedMode = 'correspondence';
                        selectedDuration = 1;
                      }),
                    ),
                  ],
                ),
                const SizedBox(height: 16),
                Align(
                  alignment: Alignment.centerLeft,
                  child: Text(
                    selectedMode == 'blitz'
                        ? 'Минут на партию каждому'
                        : 'Дней на каждый ход',
                  ),
                ),
                const SizedBox(height: 8),
                Wrap(
                  spacing: 8,
                  runSpacing: 8,
                  children: durations.map((duration) {
                    return ChoiceChip(
                      label: Text('$duration'),
                      selected: selectedDuration == duration,
                      selectedColor: const Color(0xFF285D52),
                      onSelected: (_) => updateDialog(
                        () => selectedDuration = duration,
                      ),
                    );
                  }).toList(),
                ),
              ],
            ),
            actions: [
              TextButton(
                onPressed: () => Navigator.pop(dialogContext),
                child: const Text('Отмена'),
              ),
              ElevatedButton(
                onPressed: () async {
                  if (!await ensureGameCreationAllowed()) return;
                  sendMessage({
                    'type': 'create_invitation',
                    'userId': publicProfileUserId,
                    'mode': selectedMode,
                    'duration': selectedDuration,
                    'adRewarded': activeGameCount >= 3,
                  });
                  if (dialogContext.mounted) {
                    Navigator.pop(dialogContext);
                  }
                },
                child: const Text('Отправить'),
              ),
            ],
          );
        },
      );
    },
  );
}

  void requestLeaderboard() {
    if (!isAuthenticated || channel == null) return;
    setState(() => isLoadingLeaderboard = true);
    sendMessage({'type': 'get_leaderboard'});
  }

  void openLeaderboard() {
    setState(() {
      showLeaderboardPage = true;
      showHistoryPage = false;
      errorMessage = '';
    });
    requestLeaderboard();
  }

  void openHistory() {
    setState(() {
      showHistoryPage = true;
      showLeaderboardPage = false;
      errorMessage = '';
    });
    requestMyGames();
  }

  String describeLastMove(dynamic value) {
    if (value == null || value.toString().isEmpty) return 'Нет данных';
    final date = DateTime.tryParse(value.toString())?.toLocal();
    if (date == null) return 'Нет данных';
    final difference = currentTime.difference(date);
    if (difference.inSeconds < 60) return 'Только что';
    if (difference.inMinutes < 60) return '${difference.inMinutes} мин. назад';
    if (difference.inHours < 24) return '${difference.inHours} ч. назад';
    if (difference.inDays == 1) return 'Вчера';
    if (difference.inDays < 7) return '${difference.inDays} дн. назад';
    return '${date.day.toString().padLeft(2, '0')}.${date.month.toString().padLeft(2, '0')}.${date.year}';
  }

  IconData gameModeIcon(String? mode) => mode == 'blitz'
      ? Icons.timer_outlined
      : Icons.wb_sunny_outlined;

  Widget buildGameModeIcon(String? mode, {double iconSize = 17}) {
    return Tooltip(
      message: mode == 'blitz' ? 'Блиц' : 'Заочные',
      child: Icon(
        gameModeIcon(mode),
        size: iconSize,
        color: const Color(0xFF55C6A9),
      ),
    );
  }

  Widget buildGameModeLabel(String? mode, {double iconSize = 17}) {
    final isBlitz = mode == 'blitz';
    return Row(
      mainAxisSize: MainAxisSize.min,
      children: [
        buildGameModeIcon(mode, iconSize: iconSize),
        const SizedBox(width: 5),
        Text(isBlitz ? 'Блиц' : 'Заочные'),
      ],
    );
  }

  Widget buildLeaderboard(double width) {
    final ratingKey = leaderboardMode == 'blitz'
        ? 'blitzRating'
        : 'correspondenceRating';
    final sorted = [...leaderboardPlayers]
      ..sort((a, b) => ((b[ratingKey] as num?)?.toInt() ?? 1200)
          .compareTo((a[ratingKey] as num?)?.toInt() ?? 1200));
    final query = leaderboardSearchController.text.trim().toLowerCase();
    final filtered = sorted.where((player) {
      final matchesNickname =
          (player['nickname']?.toString() ?? '').toLowerCase().contains(query);
      final matchesOnline = !leaderboardOnlyOnline || player['isOnline'] == true;
      return matchesNickname && matchesOnline;
    }).toList();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(children: [
          const Expanded(child: Text('РЕЙТИНГ', style: TextStyle(
            fontSize: 18, fontWeight: FontWeight.bold, letterSpacing: 1.2,
          ))),
          IconButton(tooltip: 'Обновить', onPressed: requestLeaderboard,
            icon: const Icon(Icons.refresh)),
        ]),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: SizedBox(
                height: 64,
                child: OutlinedButton.icon(
                  onPressed: () => setState(() => leaderboardMode = 'blitz'),
                  icon: buildGameModeIcon('blitz', iconSize: 32),
                  label: const Text('Блиц'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(64),
                    backgroundColor: leaderboardMode == 'blitz'
                        ? const Color(0xFF285D52)
                        : Colors.transparent,
                    foregroundColor: Colors.white,
                    side: const BorderSide(color: Color(0xFF55C6A9)),
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: SizedBox(
                height: 64,
                child: OutlinedButton.icon(
                  onPressed: () =>
                      setState(() => leaderboardMode = 'correspondence'),
                  icon: buildGameModeIcon('correspondence', iconSize: 32),
                  label: const Text('Заочные'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(64),
                    backgroundColor: leaderboardMode == 'correspondence'
                        ? const Color(0xFF285D52)
                        : Colors.transparent,
                    foregroundColor: Colors.white,
                    side: const BorderSide(color: Color(0xFF55C6A9)),
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 8),
        SwitchListTile(
          contentPadding: EdgeInsets.zero,
          dense: true,
          title: const Text('Только онлайн'),
          value: leaderboardOnlyOnline,
          onChanged: (value) => setState(() => leaderboardOnlyOnline = value),
          activeThumbColor: const Color(0xFF55C6A9),
        ),
        const SizedBox(height: 4),
        TextField(
          controller: leaderboardSearchController,
          onChanged: (_) => setState(() {}),
          decoration: InputDecoration(
            hintText: 'Поиск по никнейму',
            prefixIcon: const Icon(Icons.search),
            suffixIcon: leaderboardSearchController.text.isEmpty ? null : IconButton(
              icon: const Icon(Icons.clear),
              onPressed: () { leaderboardSearchController.clear(); setState(() {}); },
            ),
            border: const OutlineInputBorder(),
          ),
        ),
        const SizedBox(height: 10),
        if (isLoadingLeaderboard && leaderboardPlayers.isEmpty)
          const Padding(padding: EdgeInsets.all(28), child: Center(child: CircularProgressIndicator()))
        else if (filtered.isEmpty)
          Padding(padding: const EdgeInsets.all(24), child: Center(child: Text(
            leaderboardPlayers.isEmpty
                ? 'Пока нет игроков.'
                : leaderboardOnlyOnline && query.isEmpty
                    ? 'Сейчас нет игроков онлайн.'
                    : 'Игроки не найдены.',
            style: const TextStyle(color: Colors.white60),
          )))
        else
          ...filtered.map((player) {
            final originalIndex = sorted.indexOf(player) + 1;
            final avatar = player['avatar']?.toString();
            final nickname = player['nickname']?.toString() ?? 'Игрок';
            final isOnline = player['isOnline'] == true;
            final rating = (player[ratingKey] as num?)?.toInt() ?? 1200;
            return Card(
              color: const Color(0xFF1B242E),
              child: ListTile(
                onTap: () {
                  final id = player['userId']?.toString();
                  if (id != null && id.isNotEmpty) requestPublicProfile(id);
                },
                leading: Row(mainAxisSize: MainAxisSize.min, children: [
                  SizedBox(width: 30, child: Text('$originalIndex.',
                    style: const TextStyle(color: Colors.white54, fontWeight: FontWeight.bold))),
                  CircleAvatar(
                    backgroundImage: avatarImageProvider(avatar),
                    child: avatarImageProvider(avatar) == null
                        ? Icon(avatarPresetIcon(avatar))
                        : null,
                  ),
                ]),
                title: Text(nickname, maxLines: 1, overflow: TextOverflow.ellipsis,
                  style: const TextStyle(fontWeight: FontWeight.w600)),
                subtitle: Column(crossAxisAlignment: CrossAxisAlignment.start, children: [
                  Text(isOnline ? '● В сети' : '○ Не в сети',
                    style: TextStyle(fontSize: 12, color: isOnline ? const Color(0xFF55C6A9) : Colors.white54)),
                  Text('Последний ход: ${describeLastMove(player['lastMoveAt'])}',
                    style: const TextStyle(fontSize: 11, color: Colors.white54)),
                ]),
                trailing: Row(
                  mainAxisSize: MainAxisSize.min,
                  children: [
                    Icon(
                      gameModeIcon(leaderboardMode),
                      color: const Color(0xFF55C6A9),
                      size: 18,
                    ),
                    const SizedBox(width: 7),
                    Text('$rating', style: const TextStyle(
                      color: Color(0xFF55C6A9),
                      fontSize: 17,
                      fontWeight: FontWeight.bold,
                    )),
                  ],
                ),
              ),
            );
          }),
      ],
    );
  }

  void requestOnlinePlayers() {
    if (!isAuthenticated || channel == null) return;

    setState(() {
      isLoadingOnlinePlayers = true;
    });

    sendMessage({'type': 'get_online_players'});
  }

  void showOnlinePlayers() {
    requestOnlinePlayers();
    onlinePlayersRefreshTimer?.cancel();

    onlinePlayersRefreshTimer = Timer.periodic(
      const Duration(seconds: 3),
      (_) {
        if (!mounted || onlinePlayersDialogSetState == null) {
          onlinePlayersRefreshTimer?.cancel();
          onlinePlayersRefreshTimer = null;
          return;
        }
        requestOnlinePlayers();
      },
    );

    showDialog(
      context: context,
      builder: (dialogContext) {
        return StatefulBuilder(
          builder: (context, updateDialog) {
            onlinePlayersDialogSetState = updateDialog;

            return AlertDialog(
              backgroundColor: const Color(0xFF1B242E),
              title: Row(
                children: [
                  const Expanded(child: Text('Игроки онлайн')),
                  IconButton(
                    tooltip: 'Обновить',
                    onPressed: requestOnlinePlayers,
                    icon: const Icon(Icons.refresh),
                  ),
                ],
              ),
              content: SizedBox(
                width: (MediaQuery.sizeOf(context).width - 64)
                    .clamp(0.0, 420.0)
                    .toDouble(),
                height: (MediaQuery.sizeOf(context).height * 0.55)
                    .clamp(180.0, 420.0)
                    .toDouble(),
                child: isLoadingOnlinePlayers && onlinePlayers.isEmpty
                    ? const Center(
                        child: CircularProgressIndicator(),
                      )
                    : onlinePlayers.isEmpty
                        ? const Text(
                            'Сейчас нет игроков онлайн.',
                            textAlign: TextAlign.center,
                          )
                        : ListView.separated(
                            shrinkWrap: true,
                            itemCount: onlinePlayers.length,
                            separatorBuilder: (_, _) =>
                                const Divider(color: Colors.white12),
                            itemBuilder: (context, index) {
                              final player = onlinePlayers[index];

                              return ListTile(
                                onTap: () {
                                  onlinePlayersRefreshTimer?.cancel();
                                  onlinePlayersRefreshTimer = null;
                                  onlinePlayersDialogSetState = null;

                                  Navigator.pop(dialogContext);

                                  final userId =
                                      player['userId']?.toString();

                                  if (userId != null &&
                                      userId.isNotEmpty) {
                                    requestPublicProfile(userId);
                                  }
                                },
                                leading: buildAvatar(player['avatar']?.toString(), radius: 20),
                                title: Text(
                                  player['nickname']?.toString() ??
                                      player['login']?.toString() ??
                                      'Игрок',
                                ),
                                subtitle: Row(
                                  children: [
                                    buildGameModeIcon('blitz', iconSize: 14),
                                    const SizedBox(width: 4),
                                    Text('${player['blitzRating'] ?? 1200}'),
                                    const SizedBox(width: 12),
                                    buildGameModeIcon('correspondence', iconSize: 14),
                                    const SizedBox(width: 4),
                                    Text('${player['correspondenceRating'] ?? 1200}'),
                                  ],
                                ),
                              );
                            },
                          ),
              ),
              actions: [
                TextButton(
                  onPressed: () {
                    onlinePlayersRefreshTimer?.cancel();
                    onlinePlayersRefreshTimer = null;
                    onlinePlayersDialogSetState = null;
                    Navigator.pop(dialogContext);
                  },
                  child: const Text('Закрыть'),
                ),
              ],
            );
          },
        );
      },
    ).then((_) {
      onlinePlayersRefreshTimer?.cancel();
      onlinePlayersRefreshTimer = null;
      onlinePlayersDialogSetState = null;
    });
  }

  Future<void> showLegalDocument(String title, String assetPath) async {
    try {
      final document = await rootBundle.loadString(assetPath);
      if (!mounted) return;
      await showDialog<void>(
        context: context,
        builder: (dialogContext) => AlertDialog(
          backgroundColor: const Color(0xFF1B242E),
          title: Text(title),
          content: SizedBox(
            width: 560,
            height: MediaQuery.of(dialogContext).size.height * 0.65,
            child: SingleChildScrollView(
              child: SelectableText(
                document,
                style: const TextStyle(height: 1.45, color: Colors.white70),
              ),
            ),
          ),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext),
              child: const Text('Закрыть'),
            ),
          ],
        ),
      );
    } catch (error) {
      if (!mounted) return;
      ScaffoldMessenger.of(context).showSnackBar(
        SnackBar(content: Text('Не удалось открыть документ: $error')),
      );
    }
  }

  Widget buildAuthScreen() {
    final title = isConsentUpdateRequired
        ? 'Подтверждение документов'
        : isRegisterMode
            ? 'Создать аккаунт'
            : 'Вход в аккаунт';

    return Scaffold(
      appBar: AppBar(
        backgroundColor: const Color(0xFF171F29),
        title: const Text(
          'ШАХМАТЫ ВТЕМНУЮ',
          maxLines: 1,
          overflow: TextOverflow.ellipsis,
          style: TextStyle(
            fontSize: 16,
            fontWeight: FontWeight.bold,
            letterSpacing: 1.2,
          ),
        ),
      ),
      body: SafeArea(
        child: Center(
          child: SingleChildScrollView(
            padding: const EdgeInsets.all(24),
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 420),
              child: Container(
                padding: const EdgeInsets.all(22),
                decoration: BoxDecoration(
                  color: const Color(0xFF1B242E),
                  borderRadius: BorderRadius.circular(14),
                  border: Border.all(
                    color: const Color(0xFF344650),
                  ),
                ),
                child: Column(
                  mainAxisSize: MainAxisSize.min,
                  crossAxisAlignment: CrossAxisAlignment.stretch,
                  children: [
                    const Icon(
                      Icons.visibility,
                      color: Color(0xFF55C6A9),
                      size: 42,
                    ),
                    const SizedBox(height: 16),
                    Text(
                      title,
                      textAlign: TextAlign.center,
                      style: const TextStyle(
                        fontSize: 21,
                        fontWeight: FontWeight.bold,
                      ),
                    ),
                    const SizedBox(height: 8),
                    Text(
                      authReady
                          ? (isConsentUpdateRequired
                              ? 'Для продолжения подтвердите актуальные документы.'
                              : 'Введите данные аккаунта.')
                          : connectionStatus,
                      textAlign: TextAlign.center,
                      style: const TextStyle(color: Colors.white70),
                    ),
                    const SizedBox(height: 22),
                    if (!isConsentUpdateRequired) TextButton(
                      onPressed: authSubmitting
                          ? null
                          : () {
                              setState(() {
                                isRegisterMode = !isRegisterMode;
                                isConsentUpdateRequired = false;
                                registrationTermsAccepted = false;
                                registrationPersonalDataConsentAccepted = false;
                                errorMessage = '';
                              });
                            },
                      child: Text(
                        isRegisterMode
                            ? 'Уже есть аккаунт? Войти'
                            : 'Нет аккаунта? Зарегистрироваться',
                      ),
                    ),
                    TextField(
                      controller: loginController,
                      enabled: authReady && !authSubmitting && !isConsentUpdateRequired,
                      textInputAction: TextInputAction.next,
                      autocorrect: false,
                      decoration: const InputDecoration(
                        labelText: 'Логин',
                        hintText: 'От 3 до 20 символов',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    const SizedBox(height: 14),
                    TextField(
                      controller: passwordController,
                      enabled: authReady && !authSubmitting && !isConsentUpdateRequired,
                      obscureText: true,
                      onSubmitted: (_) => submitAuth(),
                      decoration: const InputDecoration(
                        labelText: 'Пароль',
                        hintText: 'Не менее 8 символов',
                        border: OutlineInputBorder(),
                      ),
                    ),
                    if (isRegisterMode || isConsentUpdateRequired) ...[

                      const SizedBox(height: 14),
                      Material(
                        color: const Color(0xFF1B242E),
                        borderRadius: BorderRadius.circular(8),
                        child: CheckboxListTile(
                          value: registrationTermsAccepted,
                          onChanged: authSubmitting
                              ? null
                              : (value) => setState(() {
                                    registrationTermsAccepted = value == true;
                                  }),
                          controlAffinity: ListTileControlAffinity.leading,
                          contentPadding: EdgeInsets.zero,
                          dense: true,
                          title: const Text(
                            'Принимаю Пользовательское соглашение',
                            style: TextStyle(fontSize: 13),
                          ),
                        ),
                      ),
                      const SizedBox(height: 8),
                      Material(
                        color: const Color(0xFF1B242E),
                        borderRadius: BorderRadius.circular(8),
                        child: CheckboxListTile(
                          value: registrationPersonalDataConsentAccepted,
                          onChanged: authSubmitting
                              ? null
                              : (value) => setState(() {
                                    registrationPersonalDataConsentAccepted = value == true;
                                  }),
                          controlAffinity: ListTileControlAffinity.leading,
                          contentPadding: EdgeInsets.zero,
                          dense: true,
                          title: const Text(
                            'Даю отдельное согласие на обработку персональных данных',
                            style: TextStyle(fontSize: 13),
                          ),
                        ),
                      ),
                      Wrap(
                        alignment: WrapAlignment.center,
                        spacing: 8,
                        children: [
                          TextButton(
                            onPressed: () => showLegalDocument(
                              'Пользовательское соглашение',
                              'assets/legal/terms_of_use.txt',
                            ),
                            child: const Text('Пользовательское соглашение'),
                          ),
                          TextButton(
                            onPressed: () => showLegalDocument(
                              'Политика конфиденциальности',
                              'assets/legal/privacy_policy.txt',
                            ),
                            child: const Text('Политика конфиденциальности'),
                          ),
                          TextButton(
                            onPressed: () => showLegalDocument(
                              'Согласие на обработку персональных данных',
                              'assets/legal/personal_data_consent.txt',
                            ),
                            child: const Text('Согласие на обработку ПД'),
                          ),
                        ],
                      ),
                    ],
                    if (errorMessage.isNotEmpty) ...[
                      const SizedBox(height: 12),
                      Text(
                        errorMessage,
                        textAlign: TextAlign.center,
                        style: const TextStyle(
                          color: Colors.orangeAccent,
                          fontSize: 13,
                        ),
                      ),
                    ],
                    const SizedBox(height: 18),
                    ElevatedButton(
                      onPressed: authReady && !authSubmitting &&
                              (!(isRegisterMode || isConsentUpdateRequired) || (registrationTermsAccepted && registrationPersonalDataConsentAccepted))
                          ? submitAuth
                          : null,
                      style: ElevatedButton.styleFrom(
                        backgroundColor: const Color(0xFF285D52),
                        foregroundColor: Colors.white,
                        padding: const EdgeInsets.symmetric(vertical: 14),
                      ),
                      child: authSubmitting
                          ? const SizedBox(
                              width: 20,
                              height: 20,
                              child: CircularProgressIndicator(
                                strokeWidth: 2,
                              ),
                            )
                          : Text(
                              isConsentUpdateRequired
                                  ? 'Принять и продолжить'
                                  : isRegisterMode
                                      ? 'Зарегистрироваться'
                                      : 'Войти',
                            ),
                    ),
                  ],
                ),
              ),
            ),
          ),
        ),
      ),
    );
  }

  void cancelPlannedMove({bool restoreSelection = false}) {
    final premove = plannedPremove;
    if (premove == null || currentGameId == null) return;

    final from = premove['from'];
    final fromRow = from is Map ? (from['row'] as num?)?.toInt() : null;
    final fromCol = from is Map ? (from['col'] as num?)?.toInt() : null;

    sendMessage({
      'type': 'cancel_premove',
      'gameId': currentGameId,
    });

    setState(() {
      plannedPremove = null;

      // При отмене кнопкой возвращаем выделение исходной фигуры
      // и её варианты ходов. При отмене касанием доски этого не делаем,
      // чтобы не мешать выбору другой фигуры или нового назначения.
      if (restoreSelection &&
          fromRow != null &&
          fromCol != null &&
          fromRow >= 0 &&
          fromRow < 8 &&
          fromCol >= 0 &&
          fromCol < 8 &&
          board[fromRow][fromCol] != null &&
          board[fromRow][fromCol]['color'] == playerColor) {
        selectedRow = fromRow;
        selectedCol = fromCol;
        final savedMoves = premove['moves'];
        highlightedSquares = savedMoves is Set<String>
            ? Set<String>.from(savedMoves)
            : getServerPossibleMoves(fromRow, fromCol);
      }
      refreshBoardCells();
    });
  }

  Future<void> sendMove(
    int fromRow,
    int fromCol,
    int toRow,
    int toCol, {
    String? promotion,
  }) async {
    if (
      channel == null ||
      playerColor == null ||
      currentGameId == null ||
      gameCompleted ||
      currentGameReadOnly
    ) {
      return;
    }

    if (movePending || promotionPending) return;

    if (plannedPremove != null) cancelPlannedMove();

    if (isReviewing) {
      setState(() {
        errorMessage =
            'Вернитесь к текущей позиции, чтобы сделать ход.';
      });
      return;
    }

    if (currentTurn != playerColor) {
      setState(() {
        errorMessage = 'Сейчас ход соперника.';
      });
      return;
    }

    final optimisticBoard = buildOptimisticMoveBoard(
      board,
      fromRow,
      fromCol,
      toRow,
      toCol,
      promotion: promotion,
    );

    if (optimisticBoard == null) {
      setState(() {
        errorMessage = 'Не удалось подготовить локальное перемещение фигуры.';
      });
      return;
    }

    final moveGameId = currentGameId!;

    setState(() {
      movePending = true;
      pendingMoveGameId = moveGameId;
      selectedRow = null;
      selectedCol = null;
      highlightedSquares.clear();
      errorMessage = '';
      // Сначала показываем локальный результат хода.
      // liveBoard остаётся последней подтверждённой сервером позицией.
      board = optimisticBoard;
      moveAnimation = null;
      refreshBoardCells();
    });

    try {
      // Даём Flutter завершить кадр с уже перемещённой фигурой
      // до отправки хода и ожидания ответа сервера.
      await WidgetsBinding.instance.endOfFrame;
      if (!mounted ||
          currentGameId != moveGameId ||
          pendingMoveGameId != moveGameId) {
        return;
      }

      sendMessage({
        'type': 'move',
        'from': {
          'row': fromRow,
          'col': fromCol,
        },
        'to': {
          'row': toRow,
          'col': toCol,
        },
        'promotion': ?promotion,
      });
    } catch (error) {
      if (!mounted || currentGameId != moveGameId ||
          pendingMoveGameId != moveGameId) {
        return;
      }
      setState(() {
        movePending = false;
        pendingMoveGameId = null;
        board = copyBoard(liveBoard);
        visible = copyVisibility(liveVisible);
        shownTurn = currentTurn;
        shownWinner = winner;
        moveAnimation = null;
        errorMessage = 'Не удалось отправить ход: $error';
        refreshBoardCells();
      });
    }
  }

  Future<String?> choosePromotion(String color) {
    const choices = <String, String>{
      'queen': 'Ферзь',
      'rook': 'Ладья',
      'bishop': 'Слон',
      'knight': 'Конь',
    };

    return showDialog<String>(
      context: context,
      barrierDismissible: false,
      builder: (dialogContext) {
        return AlertDialog(
          backgroundColor: const Color(0xFF1B242E),
          title: const Text('Выберите фигуру'),
          content: Wrap(
            alignment: WrapAlignment.center,
            spacing: 8,
            runSpacing: 8,
            children: choices.entries.map((entry) {
              final pieceImage = buildPieceImage(color, entry.key, size: 48);

              return SizedBox(
                width: 112,
                child: TextButton(
                  onPressed: () {
                    Navigator.of(dialogContext).pop(entry.key);
                  },
                  child: Column(
                    mainAxisSize: MainAxisSize.min,
                    children: [
                      pieceImage,
                      Text(entry.value),
                    ],
                  ),
                ),
              );
            }).toList(),
          ),
        );
      },
    );
  }

  Future<void> onSquareTap(int row, int col) async {
    if (promotionPending || currentGameReadOnly) return;

    if (plannedPremove != null) {
      cancelPlannedMove();
      selectedRow = null;
      selectedCol = null;
      highlightedSquares.clear();
    }

    if (playerColor == null ||
        gameCompleted ||
        shownWinner != null ||
        currentGameId == null ||
        movePending) {
      return;
    }

    if (isReviewing || !visible[row][col]) return;

    final piece = board[row][col];

    if (selectedRow == null) {
      if (piece == null || piece['color'] != playerColor) return;

      setState(() {
        selectedRow = row;
        selectedCol = col;
        highlightedSquares = getServerPossibleMoves(row, col);
        errorMessage = '';
        refreshBoardCells();
      });
      return;
    }

    if (piece != null && piece['color'] == playerColor) {
      setState(() {
        selectedRow = row;
        selectedCol = col;
        highlightedSquares = getServerPossibleMoves(row, col);
        errorMessage = '';
        refreshBoardCells();
      });
      return;
    }

    final fromRow = selectedRow!;
    final fromCol = selectedCol!;

    if (currentTurn != playerColor) {
      final plannedPiece = board[fromRow][fromCol];
      if (plannedPiece == null) return;

      String? plannedPromotion;
      if (plannedPiece['type'] == 'pawn') {
        final promotionRow = playerColor == 'white' ? 0 : 7;
        if (row == promotionRow) {
          setState(() => promotionPending = true);
          plannedPromotion = await choosePromotion(playerColor!);
          if (!mounted) return;
          setState(() => promotionPending = false);
          if (plannedPromotion == null) return;
        }
      }

      final savedMoves = Set<String>.from(highlightedSquares);
      final plannedPieceData = Map<String, dynamic>.from(plannedPiece);
      setState(() {
        plannedPremove = {
          'from': {'row': fromRow, 'col': fromCol},
          'to': {'row': row, 'col': col},
          'piece': plannedPieceData,
          'moves': savedMoves,
        };
        selectedRow = null;
        selectedCol = null;
        highlightedSquares.clear();
        refreshBoardCells();
      });
      sendMessage({
        'type': 'set_premove',
        'gameId': currentGameId,
        'from': {'row': fromRow, 'col': fromCol},
        'to': {'row': row, 'col': col},
        'promotion': ?plannedPromotion,
      });
      return;
    }

    final movingPiece = board[fromRow][fromCol];

    String? promotion;

    if (movingPiece != null && movingPiece['type'] == 'pawn') {
      final color = movingPiece['color'] as String;
      final promotionRow = color == 'white' ? 0 : 7;

      if (row == promotionRow) {
        setState(() {
          promotionPending = true;
        });
        promotion = await choosePromotion(color);
        if (!mounted) return;
        setState(() {
          promotionPending = false;
          if (promotion == null) {
            selectedRow = null;
            selectedCol = null;
            highlightedSquares.clear();
            refreshBoardCells();
          }
        });
        if (promotion == null) return;
      }
    }

    sendMove(
      fromRow,
      fromCol,
      row,
      col,
      promotion: promotion,
    );
  }

  Set<String> getServerPossibleMoves(int fromRow, int fromCol) {
    return possibleMovesBySquare['$fromRow,$fromCol'] ?? <String>{};
  }

  String getPlayerName(String? color) {
    if (color == 'white') return 'Белые';
    if (color == 'black') return 'Чёрные';
    return 'Не определён';
  }

  String getPositionName(int ply) {
    if (ply == 0) return 'Начальная позиция';

    if (historyEntries.length <= ply) {
      return 'Ход $ply';
    }

    final move = historyEntries[ply]['move'];

    if (move == null) return 'Начальная позиция';

    return 'Ход $ply · ${getPlayerName(move['color'])}';
  }

  Widget buildPlayer(String name, String color) {
    final isWhite = color == 'white';
    // Цвет плашки всегда противоположен цвету фигур её игрока:
    // белые фигуры — тёмно-зелёная плашка, чёрные — светло-зелёная.
    // Цвет срубленных фигур на фон плашки не влияет.
    final isCurrentTurn = !gameCompleted &&
        shownWinner == null &&
        !isReviewing &&
        shownTurn == color;

    return AnimatedContainer(
      duration: const Duration(milliseconds: 180),
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
      decoration: BoxDecoration(
        color: isWhite
            ? const Color(0xFF4F754F)
            : const Color(0xFFC1D9B4),
        borderRadius: BorderRadius.circular(9),
        border: Border.all(
          color: isCurrentTurn
              ? const Color(0xFF35D07F)
              : isWhite
                  ? const Color(0xFF355535)
                  : const Color(0xFFA4C398),
          width: isCurrentTurn ? 2 : 1,
        ),
        boxShadow: isCurrentTurn
            ? [
                BoxShadow(
                  color: const Color(0xFF35D07F).withValues(alpha: 0.16),
                  blurRadius: 8,
                  spreadRadius: 1,
                ),
              ]
            : const [],
      ),
      child: Row(
        children: [
          buildAvatar(
            color == 'white' ? currentGameWhiteAvatar : currentGameBlackAvatar,
            radius: 16,
            backgroundColor: isWhite ? const Color(0xFF55C6A9) : const Color(0xFF526C70),
            iconColor: isWhite ? const Color(0xFF102019) : Colors.white,
          ),
          const SizedBox(width: 9),
          SizedBox(
            width: 100,
            child: InkWell(
              onTap: () {
                final userId = color == 'white'
                    ? currentGameWhiteUserId
                    : currentGameBlackUserId;
                if (userId != null && userId.isNotEmpty) {
                  requestPublicProfile(userId);
                }
              },
              borderRadius: BorderRadius.circular(4),
              child: Padding(
                padding: const EdgeInsets.symmetric(vertical: 4),
                child: Text(
                  name,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: TextStyle(
                    fontWeight: isCurrentTurn ? FontWeight.w800 : FontWeight.w600,
                    color: isWhite ? Colors.white : const Color(0xFF203126),
                    decoration: TextDecoration.underline,
                    decorationColor: isWhite ? Colors.white70 : const Color(0xFF203126),
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: 5),
          Expanded(
            child: Center(
              child: buildCapturedPieces(color),
            ),
          ),
          buildClock(color),
        ],
      ),
    );
  }

  Widget buildCapturedPieces(String color) {
    // Показываем фигуры противника, которые взял этот игрок.
    final opponentColor = color == 'white' ? 'black' : 'white';
    final captured = {
      for (final group in getCapturedGroups(color))
        group.key: group.value,
    };

    Widget pieceRow(List<String> types) {
      return Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          for (final type in types)
            for (var i = 0; i < (captured[type] ?? 0); i++)
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 0.5),
                child: buildPieceImage(opponentColor, type, size: 16),
              ),
        ],
      );
    }

    return Column(
      mainAxisSize: MainAxisSize.min,
      mainAxisAlignment: MainAxisAlignment.center,
      children: [
        pieceRow(const ['queen', 'bishop', 'knight', 'rook']),
        pieceRow(const ['king', 'pawn']),
      ],
    );
  }

  void refreshBoardCells() {
    final planned = plannedPremove;
    final rawFrom = planned?['from'];
    final rawTo = planned?['to'];
    final from = rawFrom is Map ? rawFrom : null;
    final to = rawTo is Map ? rawTo : null;

    boardPremoveFromRow = (from?['row'] as num?)?.toInt();
    boardPremoveFromCol = (from?['col'] as num?)?.toInt();
    boardPremoveToRow = (to?['row'] as num?)?.toInt();
    boardPremoveToCol = (to?['col'] as num?)?.toInt();

    final animation = moveAnimation;
    boardAnimationToRow = (animation?['toRow'] as num?)?.toInt();
    boardAnimationToCol = (animation?['toCol'] as num?)?.toInt();

    for (final revision in boardCellRevisions) {
      revision.value++;
    }
  }

  Widget buildSquare(int row, int col) {
    final premoveFromRow = boardPremoveFromRow;
    final premoveFromCol = boardPremoveFromCol;
    final premoveToRow = boardPremoveToRow;
    final premoveToCol = boardPremoveToCol;
    final animationToRow = boardAnimationToRow;
    final animationToCol = boardAnimationToCol;

    final isLight = (row + col) % 2 == 0;
    final isVisible = visible[row][col];
    final piece = board[row][col];

    final isSelected = selectedRow == row && selectedCol == col;

    final background = !isVisible
        ? Colors.black
        : isLight
            ? const Color(0xFFC1D9B4)
            : const Color(0xFF4F754F);

    final pieceType = piece?['type']?.toString() ?? '';
    final pieceColor = piece?['color']?.toString() ?? '';
    final isPremoveSquare = isVisible &&
        ((premoveFromRow == row && premoveFromCol == col) ||
            (premoveToRow == row && premoveToCol == col));

    final isAnimatingDestination =
        animationToRow == row && animationToCol == col;



    // Перетаскивание своих фигур доступно и во время хода соперника:
    // в этом случае отпускание фигуры задаёт заранее запланированный ход.
    final canReceiveDrop = !currentGameReadOnly &&
        isVisible &&
        !isReviewing &&
        !movePending &&
        !gameCompleted &&
        shownWinner == null &&
        currentGameId != null;

    final canDrag = canReceiveDrop &&
        piece != null &&
        piece['color'] == playerColor;

    final square = Listener(
      // Сырой pointer event приходит сразу при нажатии и не ждёт
      // разрешения gesture arena (tap/drag recognizers).
      behavior: HitTestBehavior.opaque,
      onPointerDown: (_) {
        // Любое касание доски отменяет ожидающий premove, включая
        // пустые/чужие клетки и начало перетаскивания.
        if (plannedPremove != null) {
          cancelPlannedMove();
        }
        if (piece != null && piece['color'] == playerColor) {
          onSquareTap(row, col);
        }
      },
      child: GestureDetector(
        // Клетки назначения обрабатываем после подтверждённого tap.
        onTap: () {
          if (piece == null || piece['color'] != playerColor) {
            onSquareTap(row, col);
          }
        },
        child: Container(
        key: Key('board-square-$row-$col'),
        decoration: BoxDecoration(
          color: background,
          border: isSelected
              ? Border.all(
                  color: const Color(0xFFFFD54F),
                  width: 3,
                )
              : null,
        ),
        child: Stack(
          children: [
            if (isVisible && col == (playerColor == 'black' ? 7 : 0))
              Positioned(
                left: playerColor == 'black' ? null : 3,
                right: playerColor == 'black' ? 3 : null,
                top: 2,
                child: Text(
                  '${8 - row}',
                  style: TextStyle(
                    fontSize: 10,
                    color: isVisible
                        ? (isLight
                            ? Colors.black54
                            : Colors.white54)
                        : Colors.white24,
                  ),
                ),
              ),
            if (isVisible && row == (playerColor == 'black' ? 0 : 7))
              Positioned(
                right: 3,
                bottom: 1,
                child: Text(
                  'abcdefgh'[col],
                  style: TextStyle(
                    fontSize: 10,
                    color: isVisible
                        ? (isLight
                            ? Colors.black54
                            : Colors.white54)
                        : Colors.white24,
                  ),
                ),
              ),
            if (highlightedSquares.contains('$row,$col') &&
                isVisible)
              Positioned.fill(
                child: IgnorePointer(
                  child: AnimatedBuilder(
                    animation: moveHintController,
                    builder: (context, child) {
                      final pulse =
                          0.30 + moveHintController.value * 0.55;

                      return DecoratedBox(
                        decoration: BoxDecoration(
                          color: const Color(0xFF55E6B5)
                              .withValues(alpha: pulse * 0.28),
                          border: Border.all(
                            color: const Color(0xFF8CFFD5)
                                .withValues(alpha: pulse),
                            width: 2.2,
                          ),
                        ),
                        child: Center(
                          child: Container(
                            width: piece == null ? 13 : 0,
                            height: piece == null ? 13 : 0,
                            decoration: BoxDecoration(
                              color: const Color(0xFF8CFFD5)
                                  .withValues(alpha: pulse),
                              shape: BoxShape.circle,
                            ),
                          ),
                        ),
                      );
                    },
                  ),
                ),
              ),
            if (isPremoveSquare)
              Positioned.fill(
                child: IgnorePointer(
                  child: AnimatedBuilder(
                    animation: moveHintController,
                    builder: (context, child) {
                      final opacity = 0.30 + moveHintController.value * 0.70;
                      return DecoratedBox(
                        decoration: BoxDecoration(
                          border: Border.all(
                            color: const Color(0xFFFFD54F)
                                .withValues(alpha: opacity),
                            width: 3,
                          ),
                          color: const Color(0xFFFFD54F)
                              .withValues(alpha: 0.16 * opacity),
                        ),
                      );
                    },
                  ),
                ),
              ),
            if (isVisible && piece != null && !isAnimatingDestination)
              Positioned.fill(
                child: Padding(
                  // Небольшой внутренний отступ не даёт краям PNG
                  // упираться в границы клетки и визуально обрезаться.
                  padding: const EdgeInsets.all(3),
                  child: Center(
                    child: FittedBox(
                      fit: BoxFit.contain,
                      child: buildPieceImage(
                        pieceColor,
                        pieceType,
                        size: 256,
                      ),
                    ),
                  ),
                ),
              ),
          ],
        ),
      ),
      ),
    );

    // В истории, на скрытых клетках и когда ходить нельзя,
    // клетке не нужен DragTarget: она всё равно не примет перенос.
    if (!canReceiveDrop) return square;

    return DragTarget<int>(
      onWillAcceptWithDetails: (details) {
        final sourceRow = details.data ~/ 8;
        final sourceCol = details.data % 8;

        return isVisible &&
            !isReviewing &&
            !movePending &&
            !gameCompleted &&
            shownWinner == null &&
            currentGameId != null &&
            (sourceRow != row || sourceCol != col) &&
            // Не принимаем перенос на другую свою фигуру.
            (piece == null || piece['color'] != playerColor);
      },
      onAcceptWithDetails: (details) {
        final sourceRow = details.data ~/ 8;
        final sourceCol = details.data % 8;

        // onSquareTap/sendMove вызовет setState только если действительно
        // нужно изменить выделение или отправить ход.
        selectedRow = sourceRow;
        selectedCol = sourceCol;
        errorMessage = '';
        onSquareTap(row, col);
      },
      builder: (context, candidateData, rejectedData) {
        if (!canDrag) return square;

        return Draggable<int>(
          data: row * 8 + col,
          maxSimultaneousDrags: 1,
          dragAnchorStrategy: childDragAnchorStrategy,
          feedback: Material(
            color: Colors.transparent,
            child: SizedBox(
              width: 68,
              height: 68,
              child: buildPieceImage(pieceColor, pieceType, size: 64),
            ),
          ),
          childWhenDragging: Opacity(
            opacity: 0.25,
            child: square,
          ),
          onDragStarted: () {
            setState(() {
              selectedRow = row;
              selectedCol = col;
              highlightedSquares =
                  getServerPossibleMoves(row, col);
              errorMessage = '';
              refreshBoardCells();
            });
          },
          onDraggableCanceled: (velocity, offset) {
            if (!mounted) return;

            setState(() {
              selectedRow = null;
              selectedCol = null;
              highlightedSquares.clear();
              refreshBoardCells();
            });
          },
          onDragEnd: (details) {
            if (details.wasAccepted || !mounted) return;

            setState(() {
              selectedRow = null;
              selectedCol = null;
              highlightedSquares.clear();
              refreshBoardCells();
            });
          },
          child: square,
        );
      },
    );
  }

  Widget buildBoard(double size) {
    return Container(
      width: size,
      height: size,
      padding: const EdgeInsets.all(3),
      decoration: BoxDecoration(
        color: const Color(0xFF303B45),
        borderRadius: BorderRadius.circular(5),
        border: Border.all(
          color: const Color(0xFF53616D),
        ),
      ),
      child: LayoutBuilder(
        builder: (context, constraints) {
          final cellWidth = constraints.maxWidth / 8;
          final cellHeight = constraints.maxHeight / 8;
          final animation = moveAnimation;
          // Клетки читают актуальное состояние из State при уведомлении.

          final fromRow = animation == null
              ? 0
              : animation['fromRow'] as int;
          final fromCol = animation == null
              ? 0
              : animation['fromCol'] as int;
          final toRow = animation == null
              ? 0
              : animation['toRow'] as int;
          final toCol = animation == null
              ? 0
              : animation['toCol'] as int;

          final displayFromRow =
              playerColor == 'black' ? 7 - fromRow : fromRow;
          final displayFromCol =
              playerColor == 'black' ? 7 - fromCol : fromCol;
          final displayToRow =
              playerColor == 'black' ? 7 - toRow : toRow;
          final displayToCol =
              playerColor == 'black' ? 7 - toCol : toCol;

          final piece = animation?['piece'] as Map?;
          final animatedColor = piece?['color']?.toString() ?? '';
          final animatedType = piece?['type']?.toString() ?? '';

          return Stack(
            clipBehavior: Clip.hardEdge,
            children: [
              Positioned.fill(
                child: boardGrid,
              ),
              if (animation != null && animatedType.isNotEmpty)
                TweenAnimationBuilder<Offset>(
                  key: ValueKey(animation['id']),
                  tween: Tween<Offset>(
                    begin: Offset(
                      displayFromCol * cellWidth,
                      displayFromRow * cellHeight,
                    ),
                    end: Offset(
                      displayToCol * cellWidth,
                      displayToRow * cellHeight,
                    ),
                  ),
                  duration: Duration.zero,
                  curve: Curves.linear,
                  onEnd: () {
                    if (!mounted ||
                        moveAnimation?['id'] != animation['id']) {
                      return;
                    }
                    setState(() {
                      moveAnimation = null;
                      refreshBoardCells();
                    });
                  },
                  builder: (context, offset, child) {
                    return Transform.translate(
                      offset: offset,
                      child: child,
                    );
                  },
                  child: SizedBox(
                    width: cellWidth,
                    height: cellHeight,
                    child: IgnorePointer(
                      child: Center(
                        child: FittedBox(
                          child: buildPieceImage(
                            animatedColor,
                            animatedType,
                            size: 256,
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          );
        },
      ),
    );
  }

  List<MapEntry<String, int>> getCapturedGroups(String capturerColor) {
    const pieceOrder = [
      'queen',
      'rook',
      'bishop',
      'knight',
      'pawn',
      'king',
    ];

    final counts = <String, int>{};
    if (historyEntries.isEmpty) return [];

    final lastPly = selectedPly.clamp(0, historyEntries.length - 1);

    // Учитываем только взятия, совершённые к выбранному ходу истории.
    for (var ply = 1; ply <= lastPly; ply++) {
      final move = historyEntries[ply]['move'];
      if (move is! Map) continue;

      final capturedPiece = move['capturedPiece'];
      if (capturedPiece is! Map) continue;

      // Определяем сторону взятой фигуры по самой фигуре, а не по
      // полю цвета хода: так обе плашки не зависят от метки хода.
      final capturedColor = capturedPiece['color']?.toString();
      final expectedCapturedColor =
          capturerColor == 'white' ? 'black' : 'white';
      if (capturedColor != expectedCapturedColor) continue;

      final type = capturedPiece['type']?.toString();
      if (type == null || !pieceOrder.contains(type)) continue;

      counts[type] = (counts[type] ?? 0) + 1;
    }

    return pieceOrder
        .where((type) => (counts[type] ?? 0) > 0)
        .map((type) => MapEntry(type, counts[type]!))
        .toList();
  }

  Widget buildHistoryPanel(double width) {
    final maxPly = latestPly;
    final canGoBack = historyEntries.isNotEmpty && selectedPly > 0;
    final canGoForward =
        historyEntries.isNotEmpty && selectedPly < maxPly;

    Widget historyControl({
      required String tooltip,
      required IconData icon,
      required VoidCallback? onPressed,
    }) {
      return IconButton(
        tooltip: tooltip,
        onPressed: onPressed,
        icon: Icon(icon, size: 23),
        style: IconButton.styleFrom(
          fixedSize: const Size(42, 42),
          minimumSize: const Size(42, 42),
          maximumSize: const Size(42, 42),
          padding: EdgeInsets.zero,
          shape: const CircleBorder(),
          backgroundColor: const Color(0xFF285D52),
          foregroundColor: Colors.white,
          disabledBackgroundColor: const Color(0xFF26333A),
          disabledForegroundColor: Colors.white24,
          side: const BorderSide(color: Color(0xFF55C6A9), width: 1.2),
        ),
      );
    }

    return Container(
      width: width,
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 6),
      decoration: BoxDecoration(
        color: const Color(0xFF1B242E),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFF344650)),
      ),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: Row(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            historyControl(
              tooltip: 'В начало',
              onPressed: canGoBack ? goToStart : null,
              icon: Icons.first_page,
            ),
            const SizedBox(width: 6),
            historyControl(
              tooltip: 'Предыдущая позиция',
              onPressed: canGoBack ? goPrevious : null,
              icon: Icons.chevron_left,
            ),
            const SizedBox(width: 10),
            Container(
              constraints: const BoxConstraints(minWidth: 105),
              padding: const EdgeInsets.symmetric(horizontal: 12, vertical: 8),
              decoration: BoxDecoration(
                color: const Color(0xFF101820),
                borderRadius: BorderRadius.circular(8),
              ),
              child: Text(
                '${historyEntries.isEmpty ? 0 : selectedPly} / $maxPly',
                textAlign: TextAlign.center,
                style: const TextStyle(fontWeight: FontWeight.bold, fontSize: 15),
              ),
            ),
            const SizedBox(width: 10),
            historyControl(
              tooltip: 'Следующая позиция',
              onPressed: canGoForward ? goNext : null,
              icon: Icons.chevron_right,
            ),
            const SizedBox(width: 6),
            historyControl(
              tooltip: 'В конец',
              onPressed: canGoForward ? goToLive : null,
              icon: Icons.last_page,
            ),
          ],
        ),
      ),
    );
  }

  Widget buildGameCard(
    Map<String, dynamic> game, {
    bool compact = false,
  }) {
    final gameId = game['gameId']?.toString() ?? '';
    final opponent =
        game['opponentNickname']?.toString() ?? 'Соперник';
    final yourTurn = game['yourTurn'] == true;
    final isFinished =
        game['winner'] != null || game['completedAt'] != null;
    final isSelected = gameId == currentGameId;

    final rawClock = game['clock'];
    final clock = rawClock is Map ? rawClock : null;
    final playerColor = game['color']?.toString() ?? '';
    final correspondence = game['mode']?.toString() == 'correspondence';

    int? remainingTimeMs() {
      if (clock == null || (playerColor != 'white' && playerColor != 'black')) {
        return null;
      }
      final key = playerColor == 'white'
          ? 'whiteTimeRemainingMs'
          : 'blackTimeRemainingMs';
      final remaining = (clock[key] as num?)?.toInt();
      if (remaining == null) return null;
      final serverTime = DateTime.tryParse(clock['serverTime']?.toString() ?? '');
      final isRunning = clock['isRunning'] == true &&
          clock['currentTurn']?.toString() == playerColor;
      final elapsed = isRunning && serverTime != null
          ? DateTime.now().difference(serverTime).inMilliseconds.clamp(0, 1 << 30)
          : 0;
      return (remaining - elapsed).clamp(0, 1 << 30);
    }

    return Card(
      color: isSelected
          ? const Color(0xFF263F3B)
          : const Color(0xFF1B242E),
      margin: const EdgeInsets.symmetric(vertical: 5),
      shape: RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(10),
        side: BorderSide(
          color: isSelected
              ? const Color(0xFF55C6A9)
              : const Color(0xFF344650),
        ),
      ),
      child: ListTile(
        onTap: gameId.isEmpty || isSelected
            ? null
            : () => selectGame(gameId),
        leading: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            buildAvatar(game['opponentAvatar']?.toString(), radius: 18),
            const SizedBox(width: 8),
            Icon(
              isFinished
                  ? Icons.emoji_events_outlined
                  : yourTurn
                      ? Icons.play_circle_outline
                      : Icons.hourglass_empty,
              color: isFinished
                  ? Colors.amber
                  : yourTurn
                      ? const Color(0xFF55C6A9)
                      : Colors.white54,
            ),
          ],
        ),
        title: Text(
          opponent,
          style: const TextStyle(fontWeight: FontWeight.bold),
        ),
        subtitle: buildGameModeLabel(game['mode']?.toString(), iconSize: 14),
        trailing: Row(
          mainAxisSize: MainAxisSize.min,
          children: [
            if (!isFinished)
              ValueListenableBuilder<int>(
                valueListenable: clockUiTick,
                builder: (context, _, _) {
                  final remaining = remainingTimeMs();
                  if (remaining == null) return const SizedBox.shrink();
                  return Padding(
                    padding: const EdgeInsets.only(right: 10),
                    child: Text(
                      formatClock(remaining, correspondence: correspondence),
                      style: TextStyle(
                        color: remaining <= 60000 && !correspondence
                            ? Colors.orangeAccent
                            : Colors.white70,
                        fontWeight: FontWeight.w600,
                        fontFeatures: const [FontFeature.tabularFigures()],
                      ),
                    ),
                  );
                },
              ),
            if ((gameChatUnreadByGame[gameId] ?? 0) > 0)
              Container(
                margin: const EdgeInsets.only(right: 8),
                padding: const EdgeInsets.symmetric(horizontal: 6, vertical: 3),
                decoration: BoxDecoration(
                  color: Colors.red,
                  borderRadius: BorderRadius.circular(10),
                ),
                child: Text(
                  (gameChatUnreadByGame[gameId] ?? 0) > 9
                      ? '9+'
                      : '${gameChatUnreadByGame[gameId]}',
                  style: const TextStyle(
                    color: Colors.white,
                    fontSize: 10,
                    fontWeight: FontWeight.bold,
                  ),
                ),
              ),
            if (isSelected)
              const Icon(Icons.check_circle, color: Color(0xFF55C6A9))
            else if (compact)
              const Icon(Icons.chevron_right)
            else
              const Icon(Icons.open_in_new),
          ],
        ),
      ),
    );
  }

  String gameDateLabel(dynamic value) {
    final date = DateTime.tryParse(value?.toString() ?? '')?.toLocal();
    if (date == null) return '—';
    return '${date.day.toString().padLeft(2, '0')}.${date.month.toString().padLeft(2, '0')}.${date.year} '
        '${date.hour.toString().padLeft(2, '0')}:${date.minute.toString().padLeft(2, '0')}';
  }

  String gameDurationLabel(dynamic value) {
    final ms = (value as num?)?.toInt() ?? 0;
    if (ms <= 0) return '—';
    final seconds = ms ~/ 1000;
    if (seconds >= 86400) return '${seconds ~/ 86400} д';
    if (seconds >= 3600) return '${seconds ~/ 3600} ч';
    if (seconds >= 60) return '${seconds ~/ 60} мин';
    return '$seconds с';
  }

  String gameMovesCountLabel(dynamic value) {
    final count = (value as num?)?.toInt() ?? 0;
    final lastTwo = count % 100;
    final last = count % 10;
    final word = lastTwo >= 11 && lastTwo <= 14
        ? 'ходов'
        : last == 1
            ? 'ход'
            : last >= 2 && last <= 4
                ? 'хода'
                : 'ходов';
    return '$count $word';
  }

  Widget buildGamesTable(double width) {
    final games = gamesTableTab == 'my' ? myGames : allGames;
    if (games.isEmpty) {
      return Container(
        width: width,
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          color: const Color(0xFF1B242E),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0xFF344650)),
        ),
        child: const Text(
          'Пока нет партий для отображения.',
          textAlign: TextAlign.center,
          style: TextStyle(color: Colors.white70),
        ),
      );
    }

    return Container(
      width: width,
      padding: const EdgeInsets.all(8),
      decoration: BoxDecoration(
        color: const Color(0xFF1B242E),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFF344650)),
      ),
      child: SingleChildScrollView(
        scrollDirection: Axis.horizontal,
        child: DataTable(
          columnSpacing: 18,
          headingRowHeight: 42,
          dataRowMinHeight: 48,
          dataRowMaxHeight: 58,
          columns: [
            if (gamesTableTab == 'my')
              const DataColumn(label: Text('Цвет')),
            const DataColumn(label: Text('Дата / время')),
            if (gamesTableTab == 'my')
              const DataColumn(label: Text('Противник'))
            else ...[
              const DataColumn(label: Text('Белый')),
              const DataColumn(label: Text('Чёрный')),
            ],
            const DataColumn(label: Text('Режим')),
            if (gamesTableTab == 'my')
              const DataColumn(label: Text('Результат')),
            const DataColumn(label: Text('Победитель')),
            const DataColumn(label: Text('Время / ходы')),
          ],
          rows: games.map((game) {
            final gameId = game['gameId']?.toString() ?? '';
            final color = game['color']?.toString();
            final isSelected = gameId == currentGameId;
            final isFinished = game['completedAt'] != null ||
                game['winner'] != null;
            final canOpen = !isFinished &&
                game['color'] == null
                ? false
                : true;
            final players = gamesTableTab == 'my'
                ? (color == 'white'
                    ? game['blackNickname']?.toString() ?? 'Игрок'
                    : color == 'black'
                        ? game['whiteNickname']?.toString() ?? 'Игрок'
                        : '—')
                : '${game['whiteNickname'] ?? 'Игрок'} — '
                    '${game['blackNickname'] ?? 'Игрок'}';
            final duration = '${gameDurationLabel(game['elapsedMs'])} · '
                '${gameMovesCountLabel(game['movesCount'])}';
            final result = game['result']?.toString() ?? '—';
            final winnerName = game['winnerNickname']?.toString() ?? '—';

            final VoidCallback? rowTap =
                canOpen && gameId.isNotEmpty && !isSelected
                    ? () => selectGame(gameId)
                    : null;

            return DataRow(
              selected: isSelected,
              cells: [
                if (gamesTableTab == 'my')
                DataCell(
                  Center(
                    child: color == 'white' || color == 'black'
                        ? Container(
                            width: 15,
                            height: 15,
                            decoration: BoxDecoration(
                              color: color == 'white'
                                  ? const Color(0xFF4F754F)
                                  : const Color(0xFFC1D9B4),
                              shape: BoxShape.circle,
                              border: Border.all(
                                color: color == 'white'
                                    ? const Color(0xFF355535)
                                    : const Color(0xFFA4C398),
                                width: 1,
                              ),
                            ),
                          )
                        : const Text('—'),
                  ),
                  onTap: rowTap,
                ),
                DataCell(
                  Text(gameDateLabel(game['createdAt'])),
                  onTap: rowTap,
                ),
                if (gamesTableTab == 'my')
                  DataCell(
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        buildAvatar(
                          game['opponentAvatar']?.toString(),
                          radius: 13,
                        ),
                        const SizedBox(width: 7),
                        Flexible(
                          child: Text(
                            players,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                    ),
                    onTap: rowTap,
                  )
                else ...[
                  DataCell(
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        buildAvatar(
                          game['whiteAvatar']?.toString(),
                          radius: 13,
                        ),
                        const SizedBox(width: 7),
                        Flexible(
                          child: Text(
                            game['whiteNickname']?.toString() ?? 'Игрок',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                    ),
                    onTap: rowTap,
                  ),
                  DataCell(
                    Row(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        buildAvatar(
                          game['blackAvatar']?.toString(),
                          radius: 13,
                        ),
                        const SizedBox(width: 7),
                        Flexible(
                          child: Text(
                            game['blackNickname']?.toString() ?? 'Игрок',
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ],
                    ),
                    onTap: rowTap,
                  ),
                ],
                DataCell(
                  Center(
                    child: buildGameModeIcon(
                      game['mode']?.toString(),
                      iconSize: 18,
                    ),
                  ),
                  onTap: rowTap,
                ),
                if (gamesTableTab == 'my')
                  DataCell(Text(result), onTap: rowTap),
                DataCell(Text(winnerName), onTap: rowTap),
                DataCell(Text(duration), onTap: rowTap),
              ],
            );
          }).toList(),
        ),
      ),
    );
  }

  Widget buildActiveGamesSection(
    String title,
    List<Map<String, dynamic>> games,
  ) {
    if (games.isEmpty) return const SizedBox.shrink();

    return Container(
      width: double.infinity,
      padding: const EdgeInsets.all(12),
      decoration: BoxDecoration(
        color: const Color(0xFF1B242E),
        borderRadius: BorderRadius.circular(12),
        border: Border.all(color: const Color(0xFF344650)),
      ),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          Row(
            children: [
              Icon(
                title == 'ВАШ ХОД' || title == 'ВАШ ХОД В ДРУГИХ ПАРТИЯХ'
                    ? Icons.play_circle_outline
                    : Icons.hourglass_empty,
                size: 16,
                color: title == 'ВАШ ХОД' || title == 'ВАШ ХОД В ДРУГИХ ПАРТИЯХ'
                    ? const Color(0xFF55C6A9)
                    : Colors.white54,
              ),
              const SizedBox(width: 7),
              Text(
                title,
                style: const TextStyle(
                  fontSize: 12,
                  letterSpacing: 1.3,
                  color: Colors.white54,
                  fontWeight: FontWeight.bold,
                ),
              ),
            ],
          ),
          const SizedBox(height: 8),
          ...games.map((game) => buildGameCard(game, compact: true)),
        ],
      ),
    );
  }

  Widget buildActiveGames(double width) {
    final myTurnGames = gamesWhereMyTurn;
    final opponentTurnGames = gamesWhereOpponentTurn;

    if (myTurnGames.isEmpty && opponentTurnGames.isEmpty) {
      return Container(
        width: width,
        padding: const EdgeInsets.all(18),
        decoration: BoxDecoration(
          color: const Color(0xFF1B242E),
          borderRadius: BorderRadius.circular(12),
          border: Border.all(color: const Color(0xFF344650)),
        ),
        child: const Text(
          'Активных партий пока нет.',
          textAlign: TextAlign.center,
          style: TextStyle(color: Colors.white70),
        ),
      );
    }

    // Фиксируем ту же ширину, что у остальных блоков лобби.
    // Без SizedBox Column растягивался до ширины внешнего ConstrainedBox.
    return SizedBox(
      width: width,
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          buildActiveGamesSection('ВАШ ХОД', myTurnGames),
          if (myTurnGames.isNotEmpty && opponentTurnGames.isNotEmpty)
            const SizedBox(height: 10),
          buildActiveGamesSection('ХОД ПРОТИВНИКА', opponentTurnGames),
        ],
      ),
    );
  }

  Widget buildHistoryPage(double width) {
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Row(
          children: [
            const Expanded(
              child: Text(
                'ИСТОРИЯ ИГР',
                style: TextStyle(
                  fontSize: 18,
                  fontWeight: FontWeight.bold,
                  letterSpacing: 1.2,
                ),
              ),
            ),
            IconButton(
              tooltip: 'Обновить',
              onPressed: requestMyGames,
              icon: const Icon(Icons.refresh),
            ),
          ],
        ),
        const SizedBox(height: 8),
        Row(
          children: [
            Expanded(
              child: SizedBox(
                height: 64,
                child: OutlinedButton.icon(
                  onPressed: () => setState(() => gamesTableTab = 'my'),
                  icon: const Icon(Icons.person, size: 23),
                  label: const Text('Мои'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(64),
                    backgroundColor: gamesTableTab == 'my'
                        ? const Color(0xFF285D52)
                        : Colors.transparent,
                    foregroundColor: Colors.white,
                    side: const BorderSide(color: Color(0xFF55C6A9)),
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                ),
              ),
            ),
            const SizedBox(width: 8),
            Expanded(
              child: SizedBox(
                height: 64,
                child: OutlinedButton.icon(
                  onPressed: () {
                    setState(() => gamesTableTab = 'all');
                    if (allGames.isEmpty) requestMyGames();
                  },
                  icon: const Icon(Icons.groups, size: 23),
                  label: const Text('Все'),
                  style: OutlinedButton.styleFrom(
                    minimumSize: const Size.fromHeight(64),
                    backgroundColor: gamesTableTab == 'all'
                        ? const Color(0xFF285D52)
                        : Colors.transparent,
                    foregroundColor: Colors.white,
                    side: const BorderSide(color: Color(0xFF55C6A9)),
                    padding: const EdgeInsets.symmetric(vertical: 12),
                  ),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: 10),
        buildGamesTable(width),
      ],
    );
  }

  Future<void> showNextRematchDialog() async {
    if (!mounted || rematchDialogOpen || pendingRematchOffers.isEmpty) return;

    final offer = pendingRematchOffers.removeAt(0);
    await showRematchDialog(offer);

    if (mounted && pendingRematchOffers.isNotEmpty) {
      showNextRematchDialog();
    }
  }

  Future<void> showRematchDialog(Map<String, dynamic> invitationData) async {
    if (!mounted || rematchDialogOpen) return;

    final offerId = invitationData['offerId']?.toString();
    rematchDialogOpen = true;

    try {
      final opponentUserId = invitationData['opponentUserId']?.toString();
      final mode = invitationData['mode']?.toString();
      final duration = (invitationData['duration'] as num?)?.toInt();

      if (opponentUserId == null ||
          opponentUserId.isEmpty ||
          (mode != 'blitz' && mode != 'correspondence') ||
          duration == null) {
        return;
      }

      final accepted = await showDialog<bool>(
        context: context,
        barrierDismissible: false,
        builder: (dialogContext) => AlertDialog(
          backgroundColor: const Color(0xFF1B242E),
          title: const Text('Реванш?'),
          actions: [
            TextButton(
              onPressed: () => Navigator.pop(dialogContext, false),
              child: const Text('Нет'),
            ),
            ElevatedButton(
              style: ElevatedButton.styleFrom(
                backgroundColor: const Color(0xFF285D52),
                foregroundColor: Colors.white,
              ),
              onPressed: () => Navigator.pop(dialogContext, true),
              child: const Text('Да'),
            ),
          ],
        ),
      );

      if (!mounted || accepted != true) return;
      if (!await ensureGameCreationAllowed()) return;

      sendMessage({
        'type': 'create_invitation',
        'userId': opponentUserId,
        'mode': mode,
        'duration': duration,
        'adRewarded': activeGameCount >= 3,
      });
    } finally {
      if (offerId != null && offerId.isNotEmpty) {
        sendMessage({
          'type': 'dismiss_rematch_offer',
          'offerId': offerId,
        });
      }
      rematchDialogOpen = false;
    }
  }

  Future<void> confirmResign() async {
    final gameId = currentGameId;
    if (gameId == null || gameCompleted) return;

    final confirmed = await showDialog<bool>(
      context: context,
      builder: (dialogContext) => AlertDialog(
        backgroundColor: const Color(0xFF1B242E),
        title: const Text('Сдаться?'),
        actions: [
          TextButton(
            onPressed: () => Navigator.pop(dialogContext, false),
            child: const Text('Продолжить игру'),
          ),
          ElevatedButton(
            style: ElevatedButton.styleFrom(
              backgroundColor: Colors.red.shade800,
              foregroundColor: Colors.white,
            ),
            onPressed: () => Navigator.pop(dialogContext, true),
            child: const Text('Сдаться'),
          ),
        ],
      ),
    );

    if (!mounted || confirmed != true || currentGameId != gameId) return;

    sendMessage({
      'type': 'resign',
      'gameId': gameId,
    });
  }

  void sendDrawAction(String action) {
    if (currentGameId == null || !gameIsActive || gameCompleted) return;
    sendMessage({
      'type': action,
      'gameId': currentGameId,
    });
  }

  String get completionReasonLabel {
    switch (completionReason) {
      case 'king_captured':
        return 'Король взят';
      case 'resignation':
        return 'Сдача';
      case 'draw_agreed':
        return 'Ничья по соглашению';
      case 'timeout':
        return 'Время истекло';
      default:
        return 'Партия завершена';
    }
  }

  Widget buildGameActions(double width) {
    if (gameCompleted) {
      return Container(
        width: width,
        padding: const EdgeInsets.all(12),
        decoration: BoxDecoration(
          color: const Color(0xFF1B242E),
          borderRadius: BorderRadius.circular(10),
          border: Border.all(color: const Color(0xFF344650)),
        ),
        child: Column(
          children: [
            Row(
              mainAxisAlignment: MainAxisAlignment.center,
              children: [
                const Text('🏁', style: TextStyle(fontSize: 22)),
                const SizedBox(width: 8),
                Flexible(
                  child: Text(
                    winner == null
                        ? 'Ничья'
                        : 'Победитель: ${winner == 'white' ? currentGameWhiteNickname ?? 'Белые' : currentGameBlackNickname ?? 'Чёрные'}',
                    textAlign: TextAlign.center,
                    style: const TextStyle(
                      fontWeight: FontWeight.bold,
                      fontSize: 16,
                    ),
                  ),
                ),
              ],
            ),
            const SizedBox(height: 5),
            Text(
              completionReasonLabel,
              style: const TextStyle(color: Colors.white60, fontSize: 12),
            ),
          ],
        ),
      );
    }

    if (!gameIsActive) {
      return SizedBox(
        width: width,
        child: Column(
          children: [
            const Text(
              'Игровые часы начнут отсчёт после первого хода каждого игрока.',
              textAlign: TextAlign.center,
              style: TextStyle(color: Colors.white60, fontSize: 12),
            ),
            const SizedBox(height: 8),
            SizedBox(
              width: double.infinity,
              child: OutlinedButton.icon(
                onPressed: confirmResign,
                icon: const Icon(Icons.flag_outlined),
                label: const Text('Сдаться'),
                style: OutlinedButton.styleFrom(
                  foregroundColor: Colors.redAccent,
                  side: const BorderSide(color: Colors.redAccent),
                ),
              ),
            ),
            if (errorMessage.isNotEmpty) ...[
              const SizedBox(height: 8),
              Text(
                errorMessage,
                textAlign: TextAlign.center,
                style: const TextStyle(color: Colors.orangeAccent, fontSize: 12),
              ),
            ],
          ],
        ),
      );
    }

    final bool myDrawOffer = drawOfferBy == playerColor;
    final bool opponentDrawOffer =
        drawOfferBy != null && drawOfferBy != playerColor;

    return SizedBox(
      width: width,
      child: Column(
        children: [
          if (opponentDrawOffer) ...[
            const Text(
              'Соперник предлагает ничью',
              style: TextStyle(
                color: Color(0xFF55C6A9),
                fontWeight: FontWeight.w600,
              ),
            ),
            const SizedBox(height: 8),
            Row(
              children: [
                Expanded(
                  child: ElevatedButton(
                    onPressed: () => sendDrawAction('accept_draw'),
                    style: ElevatedButton.styleFrom(
                      backgroundColor: const Color(0xFF285D52),
                      foregroundColor: Colors.white,
                    ),
                    child: const Text('Принять'),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton(
                    onPressed: () => sendDrawAction('decline_draw'),
                    child: const Text('Отклонить'),
                  ),
                ),
              ],
            ),
          ] else ...[
            if (myDrawOffer) ...[
              const Text(
                'Предложение ничьей отправлено',
                style: TextStyle(color: Colors.white70, fontSize: 12),
              ),
              const SizedBox(height: 6),
            ],
            Row(
              children: [
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: () => sendDrawAction(
                      myDrawOffer ? 'withdraw_draw_offer' : 'offer_draw',
                    ),
                    icon: Icon(
                      myDrawOffer
                          ? Icons.undo
                          : Icons.handshake_outlined,
                      size: 18,
                    ),
                    label: Text(
                      myDrawOffer ? 'Отозвать ничью' : 'Предложить ничью',
                      textAlign: TextAlign.center,
                    ),
                  ),
                ),
                const SizedBox(width: 8),
                Expanded(
                  child: OutlinedButton.icon(
                    onPressed: confirmResign,
                    icon: const Icon(Icons.flag_outlined, size: 18),
                    label: const Text('Сдаться'),
                    style: OutlinedButton.styleFrom(
                      foregroundColor: Colors.redAccent,
                      side: const BorderSide(color: Colors.redAccent),
                    ),
                  ),
                ),
              ],
            ),
          ],
          if (errorMessage.isNotEmpty) ...[
            const SizedBox(height: 8),
            Text(
              errorMessage,
              textAlign: TextAlign.center,
              style: const TextStyle(
                color: Colors.orangeAccent,
                fontSize: 12,
              ),
            ),
          ],
        ],
      ),
    );
  }

  Widget buildGameScreen(double boardSize, double availableHeight) {
    final isMyTurnNow =
        !gameCompleted &&
        shownWinner == null &&
        playerColor != null &&
        shownTurn == playerColor &&
        !isReviewing;

    // На широком экране браузера доска и её верхние элементы находятся слева,
    // а история, результат и управление — справа.
    final isWideWebLayout = kIsWeb && MediaQuery.sizeOf(context).width >= 900;
    final widthBasedContentWidth =
        isWideWebLayout ? (boardSize - 24) / 2 : boardSize;
    // В веб-режиме учитываем только реальную высоту элементов над и под доской,
    // чтобы свободное место окна браузера использовалось для увеличения доски.
    final heightBasedContentWidth =
        (availableHeight - 160).clamp(0.0, double.infinity).toDouble();
    final contentWidth = isWideWebLayout &&
            heightBasedContentWidth < widthBasedContentWidth
        ? heightBasedContentWidth
        : widthBasedContentWidth;
    final boardDisplaySize = contentWidth;
    final topPlayerColor = playerColor == 'white' ? 'black' : 'white';
    final bottomPlayerColor = playerColor ?? 'white';
    final topPlayerName = topPlayerColor == 'white'
        ? currentGameWhiteNickname ?? 'Белые'
        : currentGameBlackNickname ?? 'Чёрные';
    final bottomPlayerName = bottomPlayerColor == 'white'
        ? currentGameWhiteNickname ?? 'Белые'
        : currentGameBlackNickname ?? 'Чёрные';


    if (isWideWebLayout) {
      return Row(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Expanded(
            child: ConstrainedBox(
              constraints: BoxConstraints(minHeight: availableHeight),
              child: Column(
      mainAxisAlignment: MainAxisAlignment.start,
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          width: contentWidth,
          child: Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: IconButton(
                    tooltip: 'Назад к списку партий',
                    onPressed: () {
                      final leavingGameId = currentGameId;
                      final shouldShowInterstitial = gameCompleted;

                      setState(() {
                        currentGameId = null;
                        isReviewing = false;
                        selectedRow = null;
                        selectedCol = null;
                        highlightedSquares.clear();
                        currentGameReadOnly = false;
                        errorMessage = '';
                      });
                      requestMyGames();

                      // Show only after the player leaves a completed game,
                      // so the ad never covers the final board/result.
                      if (shouldShowInterstitial && leavingGameId != null) {
                        showAfterGameInterstitial(leavingGameId);
                      }
                    },
                    icon: const Icon(Icons.arrow_back, size: 28),
                    style: IconButton.styleFrom(
                      backgroundColor: const Color(0xFF285D52),
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 12),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: OutlinedButton.icon(
                    onPressed: currentGameChatAllowed ? openGameChat : null,
                    icon: Stack(
                      clipBehavior: Clip.none,
                      children: [
                        const Icon(Icons.chat_bubble_outline),
                        if (currentGameId != null &&
                            (gameChatUnreadByGame[currentGameId!] ?? 0) > 0)
                          Positioned(
                            right: -10,
                            top: -8,
                            child: Container(
                              constraints: const BoxConstraints(
                                minWidth: 18,
                                minHeight: 18,
                              ),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 5,
                                vertical: 2,
                              ),
                              decoration: const BoxDecoration(
                                color: Color(0xFFFF3B30),
                                borderRadius: BorderRadius.all(Radius.circular(10)),
                              ),
                              alignment: Alignment.center,
                              child: Text(
                                (gameChatUnreadByGame[currentGameId!] ?? 0) > 99
                                    ? '99+'
                                    : '${gameChatUnreadByGame[currentGameId!]}',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  height: 1,
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                    label: const Text('Чат'),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: IconButton(
                    tooltip: 'Обновить список партий',
                    onPressed: requestMyGames,
                    icon: const Icon(Icons.refresh),
                    style: IconButton.styleFrom(
                      backgroundColor: const Color(0xFF285D52),
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 12),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        // Сверху всегда противник; часы соответствуют его цвету.
        SizedBox(
          width: contentWidth,
          child: buildPlayer(
            topPlayerName,
            topPlayerColor,
          ),
        ),
        const SizedBox(height: 0),

        Container(
          width: boardDisplaySize,
          height: boardDisplaySize,
          padding: const EdgeInsets.all(4),
          decoration: BoxDecoration(
            border: Border.all(
              color: isMyTurnNow
                  ? const Color(0xFF35D07F)
                  : const Color(0xFF080D12),
              width: 5,
            ),
            borderRadius: BorderRadius.circular(8),
            boxShadow: isMyTurnNow
                ? [
                    BoxShadow(
                      color: const Color(0xFF35D07F).withValues(alpha: 0.22),
                      blurRadius: 9,
                      spreadRadius: 1,
                    ),
                  ]
                : const [],
          ),
          child: Stack(
            alignment: Alignment.center,
            children: [
              RepaintBoundary(
                child: buildBoard(boardDisplaySize - 18),
              ),
              if (isReviewing && !gameCompleted)
                IgnorePointer(
                  child: SizedBox(
                    width: (boardDisplaySize - 18) / 4,
                    height: (boardDisplaySize - 18) / 4,
                    child: Center(
                      child: Text(
                        'R',
                        style: TextStyle(
                          color: Colors.red,
                          fontSize: (boardDisplaySize - 18) / 8,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 3),
        // Плашка текущего игрока сразу под нижней панелью сбитых фигур.
        SizedBox(
          width: contentWidth,
          child: buildPlayer(
            bottomPlayerName,
            bottomPlayerColor,
          ),
        ),


      ],
              ),
            ),
          ),          const SizedBox(width: 24),
          Expanded(
            child: Column(
                mainAxisSize: MainAxisSize.min,
                mainAxisAlignment: MainAxisAlignment.start,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
        buildHistoryPanel(contentWidth),
        const SizedBox(height: 14),
        buildGameActions(contentWidth),
        if (gamesWhereMyTurn.isNotEmpty) ...[
          const SizedBox(height: 14),
          SizedBox(
            width: contentWidth,
            child: buildActiveGamesSection(
              'ВАШ ХОД В ДРУГИХ ПАРТИЯХ',
              gamesWhereMyTurn,
            ),
          ),
        ],
        const SizedBox(height: 14),
        Text(
          'Клиент: ${formatVersion(appVersion)}  ·  Сервер: ${serverVersion == null ? 'не определён' : formatVersion(serverVersion!)}',
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: Color(0xFF91A0B2),
            fontSize: 11,
            fontWeight: FontWeight.w600,
          ),
        ),
                ],
              ),
            ),

        ],
      );
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SizedBox(
          width: contentWidth,
          child: Row(
            children: [
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: IconButton(
                    tooltip: 'Назад к списку партий',
                    onPressed: () {
                      final leavingGameId = currentGameId;
                      final shouldShowInterstitial = gameCompleted;

                      setState(() {
                        currentGameId = null;
                        isReviewing = false;
                        selectedRow = null;
                        selectedCol = null;
                        highlightedSquares.clear();
                        currentGameReadOnly = false;
                        errorMessage = '';
                      });
                      requestMyGames();

                      // Show only after the player leaves a completed game,
                      // so the ad never covers the final board/result.
                      if (shouldShowInterstitial && leavingGameId != null) {
                        showAfterGameInterstitial(leavingGameId);
                      }
                    },
                    icon: const Icon(Icons.arrow_back, size: 28),
                    style: IconButton.styleFrom(
                      backgroundColor: const Color(0xFF285D52),
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 12),
                    ),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: OutlinedButton.icon(
                    onPressed: currentGameChatAllowed ? openGameChat : null,
                    icon: Stack(
                      clipBehavior: Clip.none,
                      children: [
                        const Icon(Icons.chat_bubble_outline),
                        if (currentGameId != null &&
                            (gameChatUnreadByGame[currentGameId!] ?? 0) > 0)
                          Positioned(
                            right: -10,
                            top: -8,
                            child: Container(
                              constraints: const BoxConstraints(
                                minWidth: 18,
                                minHeight: 18,
                              ),
                              padding: const EdgeInsets.symmetric(
                                horizontal: 5,
                                vertical: 2,
                              ),
                              decoration: const BoxDecoration(
                                color: Color(0xFFFF3B30),
                                borderRadius: BorderRadius.all(Radius.circular(10)),
                              ),
                              alignment: Alignment.center,
                              child: Text(
                                (gameChatUnreadByGame[currentGameId!] ?? 0) > 99
                                    ? '99+'
                                    : '${gameChatUnreadByGame[currentGameId!]}',
                                style: const TextStyle(
                                  color: Colors.white,
                                  fontSize: 10,
                                  fontWeight: FontWeight.w700,
                                  height: 1,
                                ),
                              ),
                            ),
                          ),
                      ],
                    ),
                    label: const Text('Чат'),
                  ),
                ),
              ),
              const SizedBox(width: 8),
              Expanded(
                child: SizedBox(
                  height: 48,
                  child: IconButton(
                    tooltip: 'Обновить список партий',
                    onPressed: requestMyGames,
                    icon: const Icon(Icons.refresh),
                    style: IconButton.styleFrom(
                      backgroundColor: const Color(0xFF285D52),
                      foregroundColor: Colors.white,
                      padding: const EdgeInsets.symmetric(vertical: 12),
                    ),
                  ),
                ),
              ),
            ],
          ),
        ),
        const SizedBox(height: 10),
        // Сверху всегда противник; часы соответствуют его цвету.
        SizedBox(
          width: contentWidth,
          child: buildPlayer(
            topPlayerName,
            playerColor == 'white' ? 'black' : 'white',
          ),
        ),
        const SizedBox(height: 0),

        Container(
          width: boardDisplaySize,
          height: boardDisplaySize,
          padding: const EdgeInsets.all(4),
          decoration: BoxDecoration(
            border: Border.all(
              color: isMyTurnNow
                  ? const Color(0xFF35D07F)
                  : const Color(0xFF080D12),
              width: 5,
            ),
            borderRadius: BorderRadius.circular(8),
            boxShadow: isMyTurnNow
                ? [
                    BoxShadow(
                      color: const Color(0xFF35D07F).withValues(alpha: 0.22),
                      blurRadius: 9,
                      spreadRadius: 1,
                    ),
                  ]
                : const [],
          ),
          child: Stack(
            alignment: Alignment.center,
            children: [
              RepaintBoundary(
                child: buildBoard(boardDisplaySize - 18),
              ),
              if (isReviewing && !gameCompleted)
                IgnorePointer(
                  child: SizedBox(
                    width: (boardDisplaySize - 18) / 4,
                    height: (boardDisplaySize - 18) / 4,
                    child: Center(
                      child: Text(
                        'R',
                        style: TextStyle(
                          color: Colors.red,
                          fontSize: (boardDisplaySize - 18) / 8,
                          fontWeight: FontWeight.w900,
                        ),
                      ),
                    ),
                  ),
                ),
            ],
          ),
        ),
        const SizedBox(height: 3),
        // Плашка текущего игрока сразу под нижней панелью сбитых фигур.
        SizedBox(
          width: contentWidth,
          child: buildPlayer(
            bottomPlayerName,
            playerColor ?? 'white',
          ),
        ),
        const SizedBox(height: 12),


        buildHistoryPanel(contentWidth),
        const SizedBox(height: 14),
        buildGameActions(contentWidth),
        if (gamesWhereMyTurn.isNotEmpty) ...[
          const SizedBox(height: 14),
          SizedBox(
            width: contentWidth,
            child: buildActiveGamesSection(
              'ВАШ ХОД В ДРУГИХ ПАРТИЯХ',
              gamesWhereMyTurn,
            ),
          ),
        ],
      ],
    );
  }

  Widget buildLobby(double boardSize) {
    const actionButtonGap = 8.0;
    final actionButtonWidth = (boardSize - actionButtonGap * 3) / 4;
    const actionButtonHeight = 118.0;

    Widget lobbyActionButton({
      required VoidCallback onPressed,
      required IconData icon,
      required String label,
      required bool outlined,
    }) {
      final shape = RoundedRectangleBorder(
        borderRadius: BorderRadius.circular(12),
      );
      final child = SizedBox(
        width: actionButtonWidth,
        height: actionButtonHeight,
        child: Column(
          mainAxisAlignment: MainAxisAlignment.center,
          children: [
            Stack(
              clipBehavior: Clip.none,
              children: [
                Icon(icon, size: 34),
                if (label == 'Общий чат' && globalChatUnreadCount > 0)
                  Positioned(
                    right: -15,
                    top: -9,
                    child: Container(
                      constraints: const BoxConstraints(minWidth: 20, minHeight: 20),
                      padding: const EdgeInsets.symmetric(horizontal: 5, vertical: 2),
                      decoration: BoxDecoration(
                        color: const Color(0xFFE53935),
                        borderRadius: BorderRadius.circular(12),
                        border: Border.all(color: const Color(0xFF10151D), width: 1.5),
                      ),
                      alignment: Alignment.center,
                      child: Text(
                        globalChatUnreadCount > 99 ? '99+' : '$globalChatUnreadCount',
                        style: const TextStyle(
                          color: Colors.white,
                          fontSize: 11,
                          fontWeight: FontWeight.w700,
                          height: 1,
                        ),
                      ),
                    ),
                  ),
              ],
            ),
            const SizedBox(height: 7),
            Padding(
              padding: const EdgeInsets.symmetric(horizontal: 3),
              child: Text(
                label,
                textAlign: TextAlign.center,
                maxLines: 2,
                overflow: TextOverflow.ellipsis,
                style: const TextStyle(
                  fontSize: 12,
                  height: 1.1,
                  fontWeight: FontWeight.w600,
                ),
              ),
            ),
          ],
        ),
      );

      if (outlined) {
        return OutlinedButton(
          onPressed: onPressed,
          style: OutlinedButton.styleFrom(
            foregroundColor: Colors.white,
            side: const BorderSide(color: Color(0xFF55C6A9), width: 1.5),
            backgroundColor: const Color(0xFF10151D),
            shape: shape,
            padding: EdgeInsets.zero,
            fixedSize: Size(actionButtonWidth, actionButtonHeight),
            minimumSize: Size(actionButtonWidth, actionButtonHeight),
            maximumSize: Size(actionButtonWidth, actionButtonHeight),
            tapTargetSize: MaterialTapTargetSize.shrinkWrap,
          ),
          child: child,
        );
      }

      return ElevatedButton(
        onPressed: onPressed,
        style: ElevatedButton.styleFrom(
          backgroundColor: const Color(0xFF285D52),
          foregroundColor: Colors.white,
          shape: shape,
          elevation: 0,
          padding: EdgeInsets.zero,
          fixedSize: Size(actionButtonWidth, actionButtonHeight),
          minimumSize: Size(actionButtonWidth, actionButtonHeight),
          maximumSize: Size(actionButtonWidth, actionButtonHeight),
          tapTargetSize: MaterialTapTargetSize.shrinkWrap,
        ),
        child: child,
      );
    }

    void showTournamentsComingSoon() {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text('В разработке')),
      );
    }

    return Column(
      children: [
        SizedBox(
          width: boardSize,
          child: Row(
            children: [
              lobbyActionButton(
                onPressed: openLeaderboard,
                icon: Icons.bar_chart,
                label: 'Рейтинг',
                outlined: false,
              ),
              SizedBox(width: actionButtonGap),
              lobbyActionButton(
                onPressed: showTournamentsComingSoon,
                icon: Icons.emoji_events_outlined,
                label: 'Турниры',
                outlined: false,
              ),
              SizedBox(width: actionButtonGap),
              lobbyActionButton(
                onPressed: openHistory,
                icon: Icons.history,
                label: 'История игр',
                outlined: false,
              ),
              SizedBox(width: actionButtonGap),
              lobbyActionButton(
                onPressed: openGlobalChat,
                icon: Icons.groups,
                label: 'Общий чат',
                outlined: true,
              ),
            ],
          ),
        ),
        // Рекламный баннер размещается только в лобби:
        // во время партии, в истории и на экранах входа рекламы нет.
        if (adService.isEnabled) ...[
          const SizedBox(height: 12),
          SizedBox(
            width: boardSize,
            child: adService.buildBanner(
              placement: AdPlacement.lobbyBanner,
            ),
          ),
        ],
        const SizedBox(height: 12),
        buildActiveGames(boardSize),
        const SizedBox(height: 12),
        buildRequestsSection(boardSize),
        const SizedBox(height: 12),
        Text(
          'Клиент: ${formatVersion(appVersion)}  ·  Сервер: ${serverVersion == null ? 'не определён' : formatVersion(serverVersion!)}',
          textAlign: TextAlign.center,
          style: const TextStyle(
            color: Color(0xFF91A0B2),
            fontSize: 11,
            fontWeight: FontWeight.w600,
          ),
        ),
        if (errorMessage.isNotEmpty) ...[
          const SizedBox(height: 12),
          Text(
            errorMessage,
            textAlign: TextAlign.center,
            style: const TextStyle(
              color: Colors.orangeAccent,
              fontSize: 12,
            ),
          ),
        ],
      ],
    );
  }

  Future<void> disposeAdsSafely() async {
    try {
      await adService.dispose();
    } catch (_) {
      // Освобождение рекламного SDK не должно ломать закрытие экрана.
    }
  }

  @override
  void dispose() {
    isDisposing = true;
    onlinePlayersRefreshTimer?.cancel();
    clockRefreshTimer?.cancel();
    activeGamesClockTimer?.cancel();
    countdownUiTimer?.cancel();
    reconnectTimer?.cancel();
    requestUiTick.dispose();
    clockUiTick.dispose();
    for (final revision in boardCellRevisions) {
      revision.dispose();
    }
    moveHintController.dispose();
    loginController.dispose();
    passwordController.dispose();
    leaderboardSearchController.dispose();
    gameChatController.dispose();
    gameChatScrollController.dispose();
    globalChatController.dispose();
    globalChatScrollController.dispose();
    unawaited(disposeAdsSafely());
    subscription?.cancel();
    channel?.sink.close();
    super.dispose();
  }

  void syncMoveHintAnimation() {
    final needsAnimation = currentGameId != null &&
        !isReviewing &&
        (highlightedSquares.isNotEmpty || plannedPremove != null);
    if (needsAnimation && !moveHintController.isAnimating) {
      moveHintController.repeat(reverse: true);
    } else if (!needsAnimation && moveHintController.isAnimating) {
      moveHintController.stop();
    }
  }

  @override
  Widget build(BuildContext context) {
    syncMoveHintAnimation();
    final isCompactWidth = MediaQuery.sizeOf(context).width < 420;
    final isLobbyVisible = isAuthenticated &&
        !showLeaderboardPage &&
        !showHistoryPage &&
        currentGameId == null;
    final isGameplayVisible = isAuthenticated &&
        currentGameId != null &&
        gameIsActive &&
        !gameCompleted &&
        !showLeaderboardPage &&
        !showHistoryPage;
    syncPlatformVisibility(
      showLobbyBanner: isLobbyVisible,
      gameplayActive: isGameplayVisible,
    );

    if (!isAuthenticated) {
      return buildAuthScreen();
    }

    return Scaffold(
      appBar: AppBar(
        backgroundColor: const Color(0xFF171F29),
        title: const Row(
          children: [
            Icon(
              Icons.visibility,
              color: Color(0xFF55C6A9),
            ),
            SizedBox(width: 10),
            Flexible(
              child: Text(
                'ШАХМАТЫ ВТЕМНУЮ',
                maxLines: 1,
                overflow: TextOverflow.ellipsis,
                style: TextStyle(
                  fontSize: 16,
                  fontWeight: FontWeight.bold,
                  letterSpacing: 1.2,
                ),
              ),
            ),
          ],
        ),
        leading: (showLeaderboardPage || showHistoryPage) ? IconButton(
          tooltip: 'Назад',
          onPressed: () => setState(() {
            showLeaderboardPage = false;
            showHistoryPage = false;
          }),
          icon: const Icon(Icons.arrow_back),
        ) : null,
        actions: [
          if (currentUserNickname != null && currentUserNickname!.isNotEmpty)
            Padding(
              padding: const EdgeInsets.only(right: 2),
              child: Center(
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxWidth: isCompactWidth ? 52 : 130,
                   ),
                  child: Text(
                    currentUserNickname!,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: const TextStyle(
                      fontSize: 13,
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ),
              ),
            ),
          IconButton(
            tooltip: 'Мой профиль',
            onPressed: openMyProfile,
            icon: buildAvatar(
              currentUserAvatar,
              radius: 16,
              backgroundColor: const Color(0xFF285D52),
              iconColor: const Color(0xFF55C6A9),
            ),
          ),
          const SizedBox(width: 6),
        ],
      ),
      body: SafeArea(
        child: LayoutBuilder(
          builder: (context, constraints) {
            final isWideWebGame = kIsWeb &&
                currentGameId != null &&
                MediaQuery.sizeOf(context).width >= 900;
            final availableWidth = (constraints.maxWidth - 24)
                .clamp(0.0, isWideWebGame ? 1240.0 : 620.0)
                .toDouble();
            // Не задаём минимальные 250 px: на узких экранах это
            // расширяло содержимое за пределы доступной ширины.
            final boardSize = availableWidth;

            return SingleChildScrollView(
              padding: const EdgeInsets.all(12),
              child: Center(
                child: ConstrainedBox(
                  constraints: BoxConstraints(
                    maxWidth: isWideWebGame ? 1280 : 720,
                  ),
                  child: showLeaderboardPage
                      ? buildLeaderboard(boardSize)
                      : showHistoryPage
                          ? buildHistoryPage(boardSize)
                          : currentGameId == null
                              ? buildLobby(boardSize)
                              : buildGameScreen(boardSize, (constraints.maxHeight - 24).clamp(0.0, double.infinity)),
                ),
              ),
            );
          },
        ),
      ),
    );
  }
}