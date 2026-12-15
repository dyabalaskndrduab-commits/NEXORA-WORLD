package com.nexora.world
import org.json.JSONObject
import java.io.IOException
import java.net.HttpURLConnection
import java.net.URL

data class NexoraPlayerProfile(val accountId:String,val username:String,val displayName:String,val bio:String,val avatarKey:String?)
object NexoraProfileApi {
 fun me(url:String,token:String)=profile(request(url,token,"GET","/api/profile/me"))
 fun byUsername(url:String,token:String,name:String):NexoraPlayerProfile {
  require(name.matches(Regex("[A-Za-z0-9_]{3,20}"))) { "اسم اللاعب غير صالح" }
  return profile(request(url,token,"GET","/api/profiles/$name"))
 }
 fun update(url:String,token:String,name:String,bio:String):NexoraPlayerProfile {
  require(name.trim().length in 2..24) { "الاسم الظاهر يجب أن يكون من 2 إلى 24 حرفاً" }
  require(bio.length<=160) { "النبذة لا يمكن أن تتجاوز 160 حرفاً" }
  return profile(request(url,token,"PATCH","/api/profile/me",JSONObject().put("displayName",name.trim()).put("bio",bio.trim())))
 }
 private fun profile(json:JSONObject):NexoraPlayerProfile {
  val p=json.optJSONObject("profile") ?: throw IOException("استجابة الملف الشخصي غير صالحة")
  val id=p.optString("accountId"); val username=p.optString("username")
  if(id.isBlank()||username.isBlank()) throw IOException("بيانات هوية اللاعب ناقصة")
  return NexoraPlayerProfile(id,username,p.optString("displayName",username),p.optString("bio",""),p.optString("avatarKey").takeIf{it.isNotBlank()&&it!="null"})
 }
 private fun request(baseUrl:String,token:String,method:String,path:String,body:JSONObject?=null):JSONObject {
  require(token.isNotBlank()) { "سجّل الدخول أولاً" }
  val base=URL(baseUrl.trim().trimEnd('/'))
  require(base.protocol.equals("https",true)&&base.host.isNotBlank()&&base.userInfo==null&&base.query==null&&base.ref==null) { "الاتصال الآمن مطلوب؛ استخدم عنوان HTTPS صحيحاً" }
  val c=(URL(base,path).openConnection() as HttpURLConnection).apply {
   requestMethod=method; connectTimeout=10000; readTimeout=10000; instanceFollowRedirects=false
   setRequestProperty("Accept","application/json"); setRequestProperty("Authorization","Bearer $token")
   if(body!=null){doOutput=true;setRequestProperty("Content-Type","application/json; charset=utf-8")}
  }
  try {
   if(body!=null)c.outputStream.use{it.write(body.toString().toByteArray(Charsets.UTF_8))}
   val status=c.responseCode
   if(status in 300..399)throw IOException("رفض تحويل الاتصال؛ تحقق من عنوان HTTPS")
   val stream=if(status in 200..299)c.inputStream else c.errorStream
   val raw=stream?.bufferedReader(Charsets.UTF_8)?.use{it.readText()}.orEmpty()
   val json=runCatching{JSONObject(raw)}.getOrNull()
   if(status !in 200..299||json==null)throw IOException(json?.optString("error")?.takeIf{it.isNotBlank()}?:"تعذر تحميل الملف الشخصي (HTTP $status)")
   return json
  } finally { c.disconnect() }
 }
}
