import 'package:flutter/widgets.dart';

import 'ad_service_stub.dart'
    if (dart.library.js_interop) 'ad_service_web.dart'
    if (dart.library.io) 'ad_service_mobile.dart' as platform;

/// Места размещения рекламы.
enum AdPlacement {
  lobbyBanner,
  afterGameInterstitial,
}

/// Общий контракт рекламного адаптера.
abstract interface class AdService {
  bool get isEnabled;

  Future<void> initialize();

  Future<void> markReady();

  /// Sticky-баннер управляется платформой и не является Flutter-виджетом.
  Widget buildBanner({required AdPlacement placement});

  Future<void> setBannerVisible(bool visible);

  Future<void> setGameplayActive(bool active);

  Future<void> showInterstitial({required AdPlacement placement});

  /// Returns true only when the user actually earned the rewarded ad reward.
  Future<bool> showRewardedAd();

  Future<void> dispose();
}

/// Создаёт реализацию для текущей платформы.
AdService createAdService() => platform.createAdService();

/// Безопасная реализация для платформ, где рекламный SDK не подключён.
class NoAdsService implements AdService {
  const NoAdsService();

  @override
  bool get isEnabled => false;

  @override
  Future<void> initialize() async {}

  @override
  Future<void> markReady() async {}

  @override
  Widget buildBanner({required AdPlacement placement}) {
    return const SizedBox.shrink();
  }

  @override
  Future<void> setBannerVisible(bool visible) async {}

  @override
  Future<void> setGameplayActive(bool active) async {}

  @override
  Future<void> showInterstitial({required AdPlacement placement}) async {}

  @override
  Future<bool> showRewardedAd() async => false;

  @override
  Future<void> dispose() async {}
}
