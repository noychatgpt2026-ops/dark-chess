import 'package:flutter/widgets.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:dark_chess_app/ads/ad_service.dart';

void main() {
  group('NoAdsService', () {
    const service = NoAdsService();

    test('реклама выключена по умолчанию', () {
      expect(service.isEnabled, isFalse);
    });

    test('баннер не занимает место в интерфейсе', () {
      expect(
        service.buildBanner(placement: AdPlacement.lobbyBanner),
        isA<SizedBox>(),
      );
    });

    test('межстраничная реклама безопасно пропускается', () async {
      await expectLater(
        service.showInterstitial(
          placement: AdPlacement.afterGameInterstitial,
        ),
        completes,
      );
    });

    test('сигнал готовности безопасно пропускается', () async {
      await expectLater(service.markReady(), completes);
    });

    test('управление видимостью и состоянием игры безопасно пропускается',
        () async {
      await expectLater(service.setBannerVisible(true), completes);
      await expectLater(service.setGameplayActive(true), completes);
    });

    test('инициализация и освобождение ресурсов не требуют SDK', () async {
      await service.initialize();
      await service.dispose();
    });
  });
}
