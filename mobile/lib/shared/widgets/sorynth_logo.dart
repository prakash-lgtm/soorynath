import 'package:flutter/material.dart';
import '../../core/constants/app_colors.dart';

class SorynthLogo extends StatelessWidget {
  final double size;
  final bool isDarkBackground;
  final bool showText;

  const SorynthLogo({
    super.key,
    this.size = 80,
    this.isDarkBackground = false,
    this.showText = false,
  });

  @override
  Widget build(BuildContext context) {
    final isDark =
        isDarkBackground || Theme.of(context).brightness == Brightness.dark;

    return Column(
      mainAxisSize: MainAxisSize.min,
      children: [
        Image.asset(
          'assets/images/sorynth_symbol_trimmed.png',
          width: size,
          height: size,
          fit: BoxFit.contain,
        ),
        if (showText) ...[
          const SizedBox(height: 16),
          Text(
            'SORYNTH',
            style: TextStyle(
              fontSize: 26,
              fontWeight: FontWeight.w900,
              letterSpacing: 3.0,
              color: isDark ? AppColors.white : AppColors.textDark,
            ),
          ),
          const SizedBox(height: 6),
          Text(
            'SIGNAL BEYOND BOUNDARIES',
            style: TextStyle(
              fontSize: 11,
              fontWeight: FontWeight.w700,
              letterSpacing: 2.2,
              color: isDark ? AppColors.secondaryBlue : AppColors.primaryBlue,
            ),
          ),
        ],
      ],
    );
  }
}

class SorynthWordmark extends StatelessWidget {
  final double width;
  final double? height;
  final bool isDarkBackground;

  const SorynthWordmark({
    super.key,
    this.width = 260,
    this.height,
    this.isDarkBackground = false,
  });

  @override
  Widget build(BuildContext context) {
    final isDark =
        isDarkBackground || Theme.of(context).brightness == Brightness.dark;

    return Image.asset(
      isDark
          ? 'assets/images/sorynth_wordmark_trimmed.png'
          : 'assets/images/sorynth_wordmark_darktext.png',
      width: width,
      height: height,
      fit: BoxFit.contain,
    );
  }
}
