# A narrator's level, 1-12, from Ibn Hajar's own words on him in «تقريب التهذيب», by the twelve
# levels he sets out in its introduction:
#   1 الصحابة
#   2 من أُكِّد مدحه: بأفعل (أوثق الناس)، أو بتكرير الصفة لفظًا (ثقة ثقة) أو معنًى (ثقة حافظ)
#   3 من أُفرد بصفة: ثقة، أو متقن، أو ثبت، أو عدل
#   4 من قصر عن الثالثة قليلًا: صدوق، أو لا بأس به، أو ليس به بأس
#   5 من قصر عن الرابعة قليلًا: صدوق سيئ الحفظ، أو صدوق يهم، أو له أوهام، أو يخطئ، أو تغيّر بأخرة؛
#     ويلتحق بذلك من رُمي بنوع من البدعة كالتشيع والقدر والنصب والإرجاء والتجهم
#   6 من ليس له من الحديث إلا القليل ولم يثبت فيه ما يُترك حديثه من أجله: مقبول حيث يُتابع، وإلا فليّن الحديث
#   7 من روى عنه أكثر من واحد ولم يوثَّق: مستور، أو مجهول الحال
#   8 من لم يوجد فيه توثيق لمعتبر، ووُجد فيه إطلاق الضعف ولو لم يُفسَّر: ضعيف
#   9 من لم يرو عنه غير واحد ولم يوثَّق: مجهول
#  10 من لم يوثَّق البتة، وضُعِّف مع ذلك بقادح: متروك، أو متروك الحديث، أو واهي الحديث، أو ساقط
#  11 من اتُّهم بالكذب
#  12 من أُطلق عليه اسم الكذب والوضع
# The «جامع» graph's rank_no is its own (it weighs other critics too, and often differs from these),
# so where Ibn Hajar's words are there, the level is read from them; elsewhere the graph's is kept.
import re

TAQRIB = 'قال في التقريب'

def words(qawl):
    """Ibn Hajar's verdict in the Taqrib, without what follows from his other books."""
    t = qawl.replace(TAQRIB, '', 1).strip()
    t = re.sub(r'^(والتهذيب|والإصابة|والمطالب العالية)\s+(وقال\s+)?', '', t)
    return re.split(r'\s+وقال في|\s+وذكره في|\s+وفي ', t)[0].strip(' .،')

def level(t):
    """The level of Ibn Hajar's words t, or None where they don't say (left to the graph)."""
    t = t.replace('ى', 'ي').replace('ئ', 'ي').replace('ؤ', 'و')
    has = lambda p: re.search(p, t)
    if has(r'مختلف في صحبت|له رؤية|يقال (له|لها) صحبة|من زعم أن له صحبة'): return None
    if has(r'^(صحابي|صحابية|له صحبة|لها صحبة|من (صغار|كبار) الصحابة)'): return 1
    if has(r'فترك'): return 10  # his last word on him (as on Layth b. Abi Sulaym)
    if has(r'^ثقة') or has(r'^(ثبت|متقن|عدل|حافظ|إمام|امام|أحد الحفاظ|احد الحفاظ)'):
        if has(r'^ثقة ثقة|^ثقة (ثبت|حافظ|متقن|حجة)|^(ثبت|حافظ|إمام|امام|أحد الحفاظ|احد الحفاظ)|أوثق|اوثق'): return 2
        return 3
    if has(r'^صدوق'):
        if has(r'سيي الحفظ|يهم|وهم|أوهام|اوهام|يخطي|يخطو|أخطأ|اخطا|تغير|اختلط|خلط|أغاليط|اغاليط|مضطرب|يغرب|لين|رمي|يتشيع|شيعي|رافضي|ناصبي|قدري|مرجي|يدلس|مدلس'):
            return 4 if has(r'^صدوق ربما') else 5
        return 4
    if has(r'^(لا بأس به|ليس به بأس|لا باس به|ليس به باس)'): return 4
    if has(r'^(مقبول|مقبولة|لين الحديث|فيه لين|لين)'): return 6
    if has(r'^(مستور|مستورة|مجهول الحال|مجهولة الحال|لا يعرف حال|لا تعرف حال)'): return 7
    if has(r'^ضعيف'): return 8
    if has(r'^(مجهول|مجهولة|لا يعرف|لا تعرف)'): return 9
    if has(r'^(متروك|واهي|ساقط)'): return 10
    if has(r'^(متهم|اتهم)'): return 11
    if has(r'^(كذاب|وضاع)'): return 12
    return None

def grade(k, qs):
    """(level, Ibn Hajar's words or '', whether the level is his) for a narrator the graph ranks k,
    with the critics' sayings qs as [(critic, saying)]: read from the Taqrib where it says, else k."""
    for who, q in qs:
        if who == 'ابن حجر العسقلاني' and q.startswith(TAQRIB):
            w = words(q); lv = level(w)
            return (lv or k), w, lv is not None
    return k, '', False
