import 'dart:async';
import 'dart:io';

import 'package:flutter/foundation.dart';
import 'package:flutter/widgets.dart';
import 'package:yandex_mobileads/mobile_ads.dart';

import 'ad_service.dart';

/// Native Android/iOS adapter. RuStore distributes the Android build; the
/// in-app ad inventory is provided by Yandex Mobile Ads.
class YandexMobileAdsService implements AdService {
  static const String _configuredBannerId =
      String.fromEnvironment('YANDEX_AD_BANNER_ID');
  static const String _configuredInterstitialId =
      String.fromEnvironment('YANDEX_AD_INTERSTITIAL_ID');
  static const String _configuredRewardedId =
      String.fromEnvironment('YANDEX_AD_REWARDED_ID');

  static const bool _ageRestricted =
      bool.fromEnvironment(
        'YANDEX_ADS_AGE_RESTRICTED',
        defaultValue: true,
      );

  // Yandex SDK consent stays false until a dedicated, legally reviewed ad-consent flow exists.
  // The app's general personal-data consent is not forwarded as ad-SDK consent.

  bool _initialized = false;
  bool _fullscreenAdShowing = false;

  String get _bannerId => _resolveId(
        _configuredBannerId,
        'demo-banner-yandex',
      );

  String get _interstitialId => _resolveId(
        _configuredInterstitialId,
        'demo-interstitial-yandex',
      );

  String get _rewardedId => _resolveId(
        _configuredRewardedId,
        'demo-rewarded-yandex',
      );

  String _resolveId(String configuredId, String demoId) {
    final value = configuredId.trim();
    if (value.isNotEmpty) return value;
    return kDebugMode ? demoId : '';
  }

  bool get _hasAnyAdUnit =>
      _bannerId.isNotEmpty ||
      _interstitialId.isNotEmpty ||
      _rewardedId.isNotEmpty;

  @override
  bool get isEnabled => _initialized && _hasAnyAdUnit;

  @override
  Future<void> initialize() async {
    if (!Platform.isAndroid && !Platform.isIOS) return;
    if (!_hasAnyAdUnit) return;

    try {
      await YandexAds.setUserConsent(false);
      await YandexAds.setLocationTracking(false);
      if (Platform.isAndroid) {
        await YandexAds.setAgeRestricted(_ageRestricted);
      }
      await YandexAds.initialize();
      _initialized = true;
    } catch (_) {
      // An unavailable or misconfigured ad SDK must never block the game.
      _initialized = false;
    }
  }

  @override
  Future<void> markReady() async {}

  @override
  Widget buildBanner({required AdPlacement placement}) {
    if (!isEnabled ||
        placement != AdPlacement.lobbyBanner ||
        _bannerId.isEmpty) {
      return const SizedBox.shrink();
    }

    return _YandexInlineBanner(adUnitId: _bannerId);
  }

  @override
  Future<void> setBannerVisible(bool visible) async {}

  @override
  Future<void> setGameplayActive(bool active) async {}

  @override
  Future<void> showInterstitial({required AdPlacement placement}) async {
    if (!isEnabled ||
        placement != AdPlacement.afterGameInterstitial ||
        _interstitialId.isEmpty ||
        _fullscreenAdShowing) {
      return;
    }

    _fullscreenAdShowing = true;
    final loader = InterstitialAdLoader();
    InterstitialAd? ad;

    try {
      ad = await loader.loadAd(
        adRequest: AdRequest(adUnitId: _interstitialId),
      );
      await ad.show();
      await ad.waitForDismiss();
    } catch (_) {
      // Ad failures are intentionally silent and do not interrupt a game.
    } finally {
      if (ad != null) {
        try {
          await ad.destroy();
        } catch (_) {}
      }
      loader.destroy();
      _fullscreenAdShowing = false;
    }
  }

  @override
  Future<bool> showRewardedAd() async {
    if (!isEnabled || _rewardedId.isEmpty || _fullscreenAdShowing) {
      return false;
    }

    _fullscreenAdShowing = true;
    final loader = RewardedAdLoader();
    RewardedAd? ad;

    try {
      ad = await loader.loadAd(
        adRequest: AdRequest(adUnitId: _rewardedId),
      );
      await ad.show();
      final reward = await ad.waitForDismiss();
      return reward != null;
    } catch (_) {
      return false;
    } finally {
      if (ad != null) {
        try {
          await ad.destroy();
        } catch (_) {}
      }
      loader.destroy();
      _fullscreenAdShowing = false;
    }
  }

  @override
  Future<void> dispose() async {
    _initialized = false;
  }
}

class _YandexInlineBanner extends StatefulWidget {
  const _YandexInlineBanner({required this.adUnitId});

  final String adUnitId;

  @override
  State<_YandexInlineBanner> createState() => _YandexInlineBannerState();
}

class _YandexInlineBannerState extends State<_YandexInlineBanner> {
  BannerAd? _banner;
  StreamSubscription<BannerAdLoadState>? _loadStateSubscription;
  bool _creationScheduled = false;
  bool _failed = false;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        final width = constraints.maxWidth.floor();

        if (!_creationScheduled && width > 0) {
          _creationScheduled = true;
          WidgetsBinding.instance.addPostFrameCallback((_) {
            if (mounted) {
              unawaited(_loadBanner(width));
            }
          });
        }

        final banner = _banner;
        if (_failed || banner == null) {
          return const SizedBox.shrink();
        }

        return AdWidget(bannerAd: banner);
      },
    );
  }

  Future<void> _loadBanner(int width) async {
    final banner = BannerAd(
      adSize: BannerAdSize.inline(
        width: width,
        maxHeight: 110,
      ),
    );
    _banner = banner;

    _loadStateSubscription = banner.loadStateStream.listen((state) {
      if (state is BannerAdLoadStateError && mounted) {
        setState(() => _failed = true);
      }
    });

    if (mounted) setState(() {});

    try {
      await banner.load(AdRequest(adUnitId: widget.adUnitId));
    } catch (_) {
      if (mounted) setState(() => _failed = true);
    }
  }

  @override
  void dispose() {
    _loadStateSubscription?.cancel();
    final banner = _banner;
    if (banner != null) {
      unawaited(banner.destroy().catchError((_) {}));
    }
    super.dispose();
  }
}

AdService createAdService() => YandexMobileAdsService();
