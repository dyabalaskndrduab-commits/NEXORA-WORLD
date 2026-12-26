package com.nexora.world
import android.app.Activity
import android.app.AlertDialog
import android.view.ViewGroup
import android.widget.Button
import android.widget.EditText
import android.widget.LinearLayout
import android.widget.TextView
import android.widget.Toast

object NexoraProfileUi {
 fun createButton(activity:Activity,serverUrl:()->String,token:()->String?):Button =
  Button(activity).apply {
   text="ملفي";textSize=10f;minHeight=0;minimumHeight=0;minWidth=0;minimumWidth=0;setPadding(7,2,7,2)
   setOnClickListener{load(activity,serverUrl,token)}
  }
 private fun load(activity:Activity,serverUrl:()->String,token:()->String?) {
  val access=token()?.takeIf{it.isNotBlank()}
  if(access==null||serverUrl().isBlank()){Toast.makeText(activity,"سجّل الدخول أولاً",Toast.LENGTH_SHORT).show();return}
  val status=TextView(activity).apply{text="جارٍ تحميل ملفك الشخصي..."}
  val dialog=AlertDialog.Builder(activity).setTitle("ملف NEXORA").setView(status).setPositiveButton("إغلاق",null).create()
  dialog.show()
  Thread {
   try {
    val p=NexoraProfileApi.me(serverUrl(),access)
    activity.runOnUiThread {
     if(activity.isFinishing)return@runOnUiThread
     val box=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(22,12,22,8)}
     box.addView(NexoraAvatarPreview(activity), LinearLayout.LayoutParams(ViewGroup.LayoutParams.MATCH_PARENT, dp(activity, 220)))
     box.addView(TextView(activity).apply{text="الاسم: "+p.displayName+" (@"+p.username+")";textSize=16f})
     box.addView(TextView(activity).apply{text="النبذة: "+p.bio.ifBlank{"لم تضف نبذة بعد"};setPadding(0,12,0,12)})
     box.addView(TextView(activity).apply{text="مظهر الشخصية: "+(p.avatarKey?:"الافتراضي")})
     dialog.setView(box)
     dialog.setButton(AlertDialog.BUTTON_NEUTRAL,"تعديل الملف"){_,_->edit(activity,serverUrl,access,p)}
     dialog.show()
    }
   } catch(e:Exception) { activity.runOnUiThread{if(!activity.isFinishing)status.text=e.localizedMessage?:"تعذر تحميل الملف الشخصي"} }
  }.start()
 }
 private fun dp(activity: Activity, value: Int): Int = (value * activity.resources.displayMetrics.density).toInt()
 private fun edit(activity:Activity,url:()->String,token:String,current:NexoraPlayerProfile) {
  val form=LinearLayout(activity).apply{orientation=LinearLayout.VERTICAL;setPadding(22,8,22,0)}
  val name=EditText(activity).apply{hint="الاسم الظاهر";setSingleLine(true);setText(current.displayName)}
  val bio=EditText(activity).apply{hint="نبذة عنك (160 حرفاً)";setText(current.bio);maxLines=3}
  form.addView(name,ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT)
  form.addView(bio,ViewGroup.LayoutParams.MATCH_PARENT,ViewGroup.LayoutParams.WRAP_CONTENT)
  AlertDialog.Builder(activity).setTitle("تعديل الملف الشخصي").setView(form)
   .setPositiveButton("حفظ"){_,_->
    // Read Android views on the UI thread before starting background work.
    val displayName=name.text.toString()
    val biography=bio.text.toString()
    Thread {
     try {
      NexoraProfileApi.update(url(),token,displayName,biography)
      activity.runOnUiThread{
       if(!activity.isFinishing){
        Toast.makeText(activity,"تم حفظ الملف الشخصي",Toast.LENGTH_SHORT).show()
        load(activity,url,{token})
       }
      }
     } catch(e:Exception){
      activity.runOnUiThread{
       if(!activity.isFinishing) Toast.makeText(activity,e.localizedMessage?:"تعذر حفظ التعديلات",Toast.LENGTH_LONG).show()
      }
     }
    }.start()
   }.setNegativeButton("إلغاء",null).show()
 }
}
