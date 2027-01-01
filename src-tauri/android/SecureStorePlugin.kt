package com.ryz.auth

import android.app.Activity
import android.content.Context
import android.content.SharedPreferences
import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import android.view.WindowManager
import androidx.biometric.BiometricManager
import androidx.biometric.BiometricPrompt
import androidx.core.content.ContextCompat
import androidx.fragment.app.FragmentActivity
import app.tauri.annotation.Command
import app.tauri.annotation.InvokeArg
import app.tauri.annotation.TauriPlugin
import app.tauri.plugin.Invoke
import app.tauri.plugin.JSObject
import app.tauri.plugin.Plugin
import java.security.KeyStore
import javax.crypto.Cipher
import javax.crypto.KeyGenerator
import javax.crypto.SecretKey
import javax.crypto.spec.GCMParameterSpec

@InvokeArg
class StoreArgs {
  lateinit var alias: String
  lateinit var value: String
}

@InvokeArg
class AliasArgs {
  lateinit var alias: String
}

@InvokeArg
class AuthArgs {
  var title: String = "Unlock RYZ Auth"
  var subtitle: String = ""
}

@InvokeArg
class FlagArgs {
  var enabled: Boolean = true
}

@TauriPlugin
class SecureStorePlugin(private val activity: Activity) : Plugin(activity) {
  private val prefs: SharedPreferences =
    activity.getSharedPreferences("ryz_secure_store", Context.MODE_PRIVATE)
  private val keyStore: KeyStore = KeyStore.getInstance("AndroidKeyStore").apply { load(null) }

  private fun getOrCreateKey(alias: String): SecretKey {
    val keyAlias = "ryz_$alias"
    val existing = keyStore.getKey(keyAlias, null) as? SecretKey
    if (existing != null) return existing
    val generator = KeyGenerator.getInstance(KeyProperties.KEY_ALGORITHM_AES, "AndroidKeyStore")
    val spec = KeyGenParameterSpec.Builder(
      keyAlias,
      KeyProperties.PURPOSE_ENCRYPT or KeyProperties.PURPOSE_DECRYPT
    )
      .setBlockModes(KeyProperties.BLOCK_MODE_GCM)
      .setEncryptionPaddings(KeyProperties.ENCRYPTION_PADDING_NONE)
      .setKeySize(256)
      .setUserAuthenticationRequired(false)
      .build()
    generator.init(spec)
    return generator.generateKey()
  }

  @Command
  fun encryptSecret(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(StoreArgs::class.java)
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.ENCRYPT_MODE, getOrCreateKey(args.alias))
      val iv = cipher.iv
      val ciphertext = cipher.doFinal(args.value.toByteArray(Charsets.UTF_8))
      val packed = Base64.encodeToString(iv + ciphertext, Base64.NO_WRAP)
      prefs.edit().putString(args.alias, packed).apply()
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Android Keystore encryption failed")
    }
  }

  @Command
  fun decryptSecret(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(AliasArgs::class.java)
      val packed = prefs.getString(args.alias, null) ?: run {
        invoke.reject("No stored secret for ${args.alias}")
        return
      }
      val data = Base64.decode(packed, Base64.DEFAULT)
      if (data.size <= 12) {
        invoke.reject("Stored secret is corrupted")
        return
      }
      val iv = data.copyOfRange(0, 12)
      val ciphertext = data.copyOfRange(12, data.size)
      val key = keyStore.getKey("ryz_${args.alias}", null) as? SecretKey ?: run {
        invoke.reject("Android Keystore key is missing")
        return
      }
      val cipher = Cipher.getInstance("AES/GCM/NoPadding")
      cipher.init(Cipher.DECRYPT_MODE, key, GCMParameterSpec(128, iv))
      val plain = String(cipher.doFinal(ciphertext), Charsets.UTF_8)
      val out = JSObject()
      out.put("value", plain)
      invoke.resolve(out)
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Android Keystore decryption failed")
    }
  }

  @Command
  fun hasSecret(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(AliasArgs::class.java)
      val out = JSObject()
      out.put("exists", prefs.contains(args.alias))
      invoke.resolve(out)
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not read secure store")
    }
  }

  @Command
  fun clearSecret(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(AliasArgs::class.java)
      prefs.edit().remove(args.alias).apply()
      try {
        keyStore.deleteEntry("ryz_${args.alias}")
      } catch (_: Exception) {
      }
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not clear secure store")
    }
  }

  @Command
  fun isBiometricAvailable(invoke: Invoke) {
    try {
      val manager = BiometricManager.from(activity)
      val allowed =
        BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.BIOMETRIC_WEAK
      val out = JSObject()
      out.put("available", manager.canAuthenticate(allowed) == BiometricManager.BIOMETRIC_SUCCESS)
      invoke.resolve(out)
    } catch (e: Exception) {
      val out = JSObject()
      out.put("available", false)
      invoke.resolve(out)
    }
  }

  @Command
  fun authenticate(invoke: Invoke) {
    val args = invoke.parseArgs(AuthArgs::class.java)
    val fragmentActivity = activity as? FragmentActivity
    if (fragmentActivity == null) {
      invoke.reject("Biometric prompt requires a FragmentActivity")
      return
    }
    activity.runOnUiThread {
      try {
        val executor = ContextCompat.getMainExecutor(activity)
        val callback = object : BiometricPrompt.AuthenticationCallback() {
          override fun onAuthenticationSucceeded(result: BiometricPrompt.AuthenticationResult) {
            val out = JSObject()
            out.put("verified", true)
            invoke.resolve(out)
          }

          override fun onAuthenticationError(errorCode: Int, errString: CharSequence) {
            invoke.reject(errString.toString())
          }
        }
        val prompt = BiometricPrompt(fragmentActivity, executor, callback)
        val builder = BiometricPrompt.PromptInfo.Builder()
          .setTitle(args.title)
          .setNegativeButtonText("Use master password")
          .setAllowedAuthenticators(
            BiometricManager.Authenticators.BIOMETRIC_STRONG or BiometricManager.Authenticators.BIOMETRIC_WEAK
          )
        if (args.subtitle.isNotBlank()) {
          builder.setSubtitle(args.subtitle)
        }
        prompt.authenticate(builder.build())
      } catch (e: Exception) {
        invoke.reject(e.message ?: "Biometric prompt failed")
      }
    }
  }

  @Command
  fun setSecureFlag(invoke: Invoke) {
    try {
      val args = invoke.parseArgs(FlagArgs::class.java)
      activity.runOnUiThread {
        if (args.enabled) {
          activity.window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)
        } else {
          activity.window.clearFlags(WindowManager.LayoutParams.FLAG_SECURE)
        }
      }
      invoke.resolve()
    } catch (e: Exception) {
      invoke.reject(e.message ?: "Could not update secure screen flag")
    }
  }
}
