package com.nexora.world

import android.content.Context
import android.opengl.GLES20
import android.opengl.GLSurfaceView
import android.opengl.Matrix
import android.util.AttributeSet
import android.view.MotionEvent
import android.view.ViewConfiguration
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
    private val touchSlop = ViewConfiguration.get(context).scaledTouchSlop.toFloat()
    private var activePointerId = MotionEvent.INVALID_POINTER_ID
    private var lastTouchX = 0f
    private var gestureMoved = false

    init {
        setEGLContextClientVersion(2)
        setRenderer(previewRenderer)
        renderMode = RENDERMODE_WHEN_DIRTY
        setBackgroundColor(0xFF111D2D.toInt())
        contentDescription = "معاينة شخصية NEXORA ثلاثية الأبعاد؛ اسحب أفقياً لتدويرها"
        isClickable = true
    }

    override fun onTouchEvent(event: MotionEvent): Boolean {
        when (event.actionMasked) {
            MotionEvent.ACTION_DOWN -> {
                activePointerId = event.getPointerId(0)
                lastTouchX = event.x
                gestureMoved = false
                parent?.requestDisallowInterceptTouchEvent(true)
                return true
            }
            MotionEvent.ACTION_POINTER_DOWN -> {
                // Keep the original pointer as the rotation driver.
                return true
            }
            MotionEvent.ACTION_MOVE -> {
                val pointerIndex = event.findPointerIndex(activePointerId)
                if (pointerIndex < 0) return true
                val x = event.getX(pointerIndex)
                val deltaX = x - lastTouchX
                lastTouchX = x
                if (kotlin.math.abs(x - event.getDownXForPointer(activePointerId)) > touchSlop) {
                    gestureMoved = true
                }
                if (kotlin.math.abs(deltaX) > 0.5f) {
                    previewRenderer.rotateBy(deltaX * 0.008f)
                    requestRender()
                }
                return true
            }
            MotionEvent.ACTION_POINTER_UP -> {
                val liftedIndex = event.actionIndex
                if (event.getPointerId(liftedIndex) == activePointerId) {
                    val replacementIndex = if (liftedIndex == 0) 1 else 0
                    if (replacementIndex < event.pointerCount) {
                        activePointerId = event.getPointerId(replacementIndex)
                        lastTouchX = event.getX(replacementIndex)
                    } else {
                        activePointerId = MotionEvent.INVALID_POINTER_ID
                    }
                }
                return true
            }
            MotionEvent.ACTION_UP -> {
                val wasTap = !gestureMoved
                resetGesture()
                if (wasTap) performClick()
                return true
            }
            MotionEvent.ACTION_CANCEL -> {
                resetGesture()
                return true
            }
        }
        return true
    }

    private fun resetGesture() {
        activePointerId = MotionEvent.INVALID_POINTER_ID
        gestureMoved = false
        parent?.requestDisallowInterceptTouchEvent(false)
    }

    override fun performClick(): Boolean {
        super.performClick()
        return true
    }

    override fun onAttachedToWindow() {
        super.onAttachedToWindow()
        onResume()
        requestRender()
    }

    override fun onDetachedFromWindow() {
        resetGesture()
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
        @Volatile private var yaw = 0f

        fun rotateBy(delta: Float) {
            yaw = (yaw + delta) % (2f * Math.PI.toFloat())
        }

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
            if (loaded) avatar.draw(viewProjection, 0f, 0f, yaw, 0f, 1.02f)
        }
    }

    private fun MotionEvent.getDownXForPointer(pointerId: Int): Float {
        val index = findPointerIndex(pointerId)
        return if (index >= 0) getX(index) - (x - getX(index)) else x
    }
}
