package com.nexora.world

import android.content.Context
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.util.AttributeSet
import android.view.View
import javax.microedition.khronos.egl.EGLConfig
import javax.microedition.khronos.opengles.GL10

/**
 * Small in-dialog preview of the same GLB avatar used by the city renderer.
 * It owns an independent GL surface so opening a profile never reparents or
 * pauses the live city scene.
 */
class NexoraAvatarPreview @JvmOverloads constructor(
    context: Context,
    attrs: AttributeSet? = null
) : GLSurfaceView(context, attrs) {
    private val previewRenderer = PreviewRenderer(context)

    init {
        setEGLContextClientVersion(2)
        setRenderer(previewRenderer)
        renderMode = RENDERMODE_WHEN_DIRTY
        setBackgroundColor(0xFF111D2D.toInt())
        contentDescription = "معاينة شخصية NEXORA ثلاثية الأبعاد"
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        onResume()
        requestRender()
    }

    override fun onDetachedFromWindow() {
        onPause()
        super.onDetachedFromWindow()
    }

    private class PreviewRenderer(context: Context) : Renderer {
        private val avatar = GlbAvatarRenderer(context)
        private val projection = FloatArray(16)
        private val view = FloatArray(16)
        private val viewProjection = FloatArray(16)
        private var width = 1
        private var height = 1
        private var loaded = false

        override fun onSurfaceCreated(gl: GL10?, config: EGLConfig?) {
            GLES20.glClearColor(0.067f, 0.114f, 0.176f, 1f)
            GLES20.glEnable(GLES20.GL_DEPTH_TEST)
            GLES20.glEnable(GLES20.GL_CULL_FACE)
            GLES20.glCullFace(GLES20.GL_BACK)
            loaded = runCatching { avatar.load() }.isSuccess
        }

        override fun onSurfaceChanged(gl: GL10?, w: Int, h: Int) {
            width = w.coerceAtLeast(1)
            height = h.coerceAtLeast(1)
            GLES20.glViewport(0, 0, width, height)
            Matrix.perspectiveM(projection, 0, 34f, width.toFloat() / height, 0.1f, 40f)
            Matrix.setLookAtM(view, 0, 0f, 1.62f, 5.8f, 0f, 1.38f, 0f, 0f, 1f, 0f)
            Matrix.multiplyMM(viewProjection, 0, projection, 0, view, 0)
        }

        override fun onDrawFrame(gl: GL10?) {
            GLES20.glClear(GLES20.GL_COLOR_BUFFER_BIT or GLES20.GL_DEPTH_BUFFER_BIT)
            if (loaded) avatar.draw(viewProjection, 0f, 0f, 0f, 0f, 1.02f)
        }
    }
}
