package expo.modules.kodicard

import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class KodiCardModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("KodiCard")

    Function("start") { base: String, auth: String, file: String, labels: Map<String, String> ->
      val ctx = appContext.reactContext ?: return@Function
      KodiCardService.start(ctx, base, auth, file, labels)
    }
  }
}
