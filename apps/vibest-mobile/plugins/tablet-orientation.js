const { AndroidConfig, withAndroidManifest, withMainActivity } = require("expo/config-plugins")

const PARTS = [
  {
    after: "import android.os.Bundle\n",
    add: "import android.content.pm.ActivityInfo\nimport android.content.res.Configuration\n",
  },
  {
    after: "class MainActivity : ReactActivity() {\n",
    add: `  private fun turnOnlyTablets() {
    requestedOrientation =
      if (resources.configuration.smallestScreenWidthDp >= 600) ActivityInfo.SCREEN_ORIENTATION_FULL_USER
      else ActivityInfo.SCREEN_ORIENTATION_PORTRAIT
  }

  override fun onConfigurationChanged(newConfig: Configuration) {
    super.onConfigurationChanged(newConfig)
    turnOnlyTablets()
  }

`,
  },
  {
    after: "override fun onCreate(savedInstanceState: Bundle?) {\n",
    add: "    turnOnlyTablets()\n",
  },
]

const withTurn = (source) =>
  PARTS.reduce((text, { after, add }) => {
    if (!text.includes(after)) throw new Error(`MainActivity of the Expo template has no ${after.trim()}`)

    return text.replace(after, () => after + add)
  }, source)

module.exports = (config) =>
  withMainActivity(
    withAndroidManifest(config, (manifest) => {
      delete AndroidConfig.Manifest.getMainActivityOrThrow(manifest.modResults).$["android:screenOrientation"]

      return manifest
    }),
    (activity) => {
      if (!activity.modResults.contents.includes("turnOnlyTablets"))
        activity.modResults.contents = withTurn(activity.modResults.contents)

      return activity
    },
  )
