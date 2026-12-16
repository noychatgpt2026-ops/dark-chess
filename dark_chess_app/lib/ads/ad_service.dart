import 'package:flutter/widgets.dart';

/// Места размещения рекламы в приложении.
enum AdPlacement {
  lobbyBanner,
  afterGameInterstitial,
  cosmeticRewarded,
}

/// Результат просмотра видео за косметическую награду.
enum RewardedAdResult {
  rewarded,
  unavailable,
  dismissed,
  failed,
}

/// Общий контракт рекламных адаптеров.
///
/// Реализации для Яндекс Игр, RuStore и iOS подключаются отдельно.
/// Игровая логика не должна зависеть от конкретного рекламного SDK.
abstract interface class AdService {
  bool get isEnabled;

  Future<void> initialize();

  Widget buildBanner({required AdPlacement placement});

  Future<void> showInterstitial({required AdPlacement placement});

  Future<RewardedAdResult> showRewarded();

  Future<void> dispose();
}

/// Безопасная реализация по умолчанию: реклама выключена.
///
/// Пока провайдер и его SDK не подключены, приложение не показывает
/// фиктивную рекламу и не блокирует игровой процесс.
class NoAdsService implements AdService {
  const NoAdsService();

  @override
  bool get isEnabled => false;

  @override
  Future<void> initialize() async {}

  @override
  Widget buildBanner({required AdPlacement placement}) {
    return const SizedBox.shrink();
  }

  @override
  Future<void> showInterstitial({required AdPlacement placement}) async {}

  @override
  Future<RewardedAdResult> showRewarded() async {
    return RewardedAdResult.unavailable;
  }

  @override
  Future<void> dispose() async {}
}
