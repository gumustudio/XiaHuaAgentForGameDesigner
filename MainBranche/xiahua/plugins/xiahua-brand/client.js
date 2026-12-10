/* global document */
/**
 * 虾滑 V2 品牌插件 — DeepSeek Harness 原生客户端模块（./client）。
 *
 * 零上游修改替换 DeepSeek Harness 的品牌展示：
 * - sidebar.brand.mark：替换为虾滑图标（移除鲸鱼 Logo）
 * - sidebar.brand.name：替换为「虾滑 V2」（移除「DSH 本地构建」与版本号）
 * - conversation.hero.brand.mark：替换为虾滑欢迎主视觉（移除鲸鱼与「探索未至之境 预览版」）
 */
window.__ModuleLoader__.load({
  id: 'xiahua-brand',
  factory: (require) => {
    var module = { exports: {} }
    var exports = module.exports
    Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })

    const React = require('react')
    const h = React.createElement

    const LOGO_DATA_URI = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAdJklEQVR42u17WYxc6XmdI8CvkRDAfvHDvESGY8FPec2DH/IcINAEeQhkBFYMW4llOIYjZRRBI2hszYxGi83RiJrJDDkz5IjkcN/3brJJNpvNZjd7r66ufbm37r7Urb27Ts7333urimT3jKDXqIEP/63bW53znW/771+/8zu//frt155fAP4F7QsTr383CIIvh2H4crvdfqXd7h5stdrnOp3uTLvdWW63e9lOr1dud3t6u9OzOt2e3e703Van56cWjawbr+2e32zL2uWaWKvnhxHvR10xN2x1bb/ZtWh6EHXKftjOen5r2Q9aM04QnbOD5kHbj15pWOHLVSP48gLf58R7/oLg+E3AfyEFT8B/1Gy13mh1usudXn+Afb52aP0h111gsDNEj9YZiAGdncT4utXbfdb6E9bbQau7g6iTmFzLveRn270hDeBt9JP/KV/8t+jwnzt+a2D50bLpBm+YfN/PY/m1wcvquu4X6ZkD3f6gm/6fPtF1ezu73d5gINbr7ww63f5uuzfYbdHo/WGH70TWqNunDZ6xZqc3DNvPGX++SQvbtBZfR71hoKw7DFrdod9K1mZn6NG47lI+u17UpnUGbtBW5oUtuY/uYHcohPDnupYTHnBdfHES168L/iUCWxLUg8HujoDtEGC3vzMkaPTolXQleOU5fp/kDMDfoxcHiediD4onm7xHoLG1+6PrML3Xii1U1gPJGRnJIKBuvLZo6nUHDAe1esraYLwMHRJBMgah/FN+OUFrSdPclwTXq69+BglprBSLxS91u/0n8ssE1KfFoPtj0OnaSUAq8N0xeJFxKyVAAR/EoNsTJEzaCHgfQft58AkBNCpBXSvAYWyTBCgLSAqNeWLoeBJYSg1PppeKX5rEua/3mdwOpOBfAJ6AF09Pel6AkzS0uzsvgm9PEvCs99V1a9L7vTEBci1eT8yPUs93Y8+n4MMYuJuAFwt8vvZbtDYcL+rHSogOfG4oNJu9r/T7O61+X2J9D88rI3jxsvJ6X4HvdAcKfDRBgJJ9Cryzt/wjuY4S7096vpV4fhJ4lAJ+FrTLey5fu7HXFWhZndS8aKhIaXZbmuZ85TNzAL3/urBFUDsvgh8o6zwX891uSsjY8y0F/kXAkybgIwU8tTH4MIoJSGXvPyd7h8CtZgSz2YTRDLlGsMNW4vVnTUiw3OYOixJsr/n6vuAXFhZ+lxl/UcmfmX3vmI89n8q+o2T/LPiou0+cTyS8aDLhpbH+XMJTHp8kIIg9bUURGpEPreko05su6iGvAw9G2IQdTHg/Mdtt7ra6u3K9KDj3JCAIOn9IQH0meyX/bj/1uhBAL9Oi/uDFhJdm+s8AHz7n+Ra93Gw9C1yZeL2ZJLtWmvE7Kt5dmtVsEbCHatNEPtIw52/igbuBTFhFJTRRCxw0whBsjCZDQBQwTJTQN4zgD/ckIIq6X02S3+6z8idYAZ94vtuLY77VHQNPvb+f59NQYOeHFq2pAL8Y9/4o23dG5c4LuyrmRfbi+QrBrzQLeLdxAa/XP8J3y+/hO9uHMW0tK2JqvgMzaI69TwLsmITdJpsrww6/ujcB7e4rsfzZ4CQxr+p6Aq6tMn3s/VGm3yvhvRDzg/j7Ug2U9Huxh1MSOkn2TxOdWCteVZlTBHSU9GtNG9tRDQf1szjt3cT16AbecT7A3xV/jL9efxvz7hYqgQndD2ARtKPAN1MC2NIAuuG/sl8CPJgkwEE3Ad+mt1XMd8eeb3fHDc5knY86g2frfJIIQ3oucD14lgm3ocPVNVodjl6jaXAaBlzbJdCIxPSU51U9n6jzkukl2dVbFma9DXy/9EucCy7hfHgWR/xP8AP953j56fdxtDqNqoSC58IU4G40VoATKgIMMzi4twJavbNJAtzpjer8QHn+mTrf232hyYlGBMTARdK+58MzGnC1GjyC9fUqAlkbdfhGHZ5WgVstwi4XYJZyMCp5mCTG9ZtUQ39c56OUgIAE2JhylvHN7E/whvFzvOcews/t9/F3pbfwnxa/jyOVKZRCgwQ4MCYJ4Go6zR1CIAH+2T0J4LR2NyUgBa88P6rzL3Z4oy5PeTy+DrwAXkMj0BoCs47A0hE6DTQdA03XUNeB3UBoaAj4M55WhkMizNI29Pw66rkNmI1GUgbjLk/i34iajHELS0EB31h7G/9t8zV8q/QjfDP/Ov7r6j/ib1d+gVvmMgpBA3WfFcFPpJ8QIaVQKoFhB3f3JqDdfSoEtOLhZlTq2vvKfqLOq9eUrtmgt8sEXlNAI99CiyWqzXLVYblq01qBjaZnqu+HFtXQoBJqBVjlbRjFTWi5NVSyy6jzXtzedlTDYzFEavxbhWYD5/Q5fG3hLfzH+e/hPy/8AH+z8g5O1u9iM6ig6DMHBAFMEjABngoId+W96qb3dB8Celnpmyn53XEOGHs9mhxsJpOcSD5iJyYeJ5imoymQXWbsXjtArxOi36VxldedyEOb5SpyLQT82dCsUgUl2JUcTBKgk4BqbgW53AIq9TwJiJOgzUrQCAOUmeTyTR3T9ireL17DodJN3DSfYj0oI+frLIUuGkFTJcFY/s2YADvYlaqiWV527za41a1wXIeMspOlbrLJeWai6/TU6zBix8V49hPw3SjAoN/BoBeh32vSWnzd5hopErotnwQ5iQp0pRZRjVNlDihuoSEEbD1FobiErcoi6swX0htwqmN5i6CHPkq+gXygKyJyoYbtQEOB96osgbofxt53mwq8kxBA6Q8ll+imW9lHAR1dNjLaap7fSQabcZcXjfr5wci4WwNHqzLBldGknLv07k6P4Lster2pQAsZO9xSkNcCvk0ZR56V5ALtOQIyJGAVtc0lFNYXsF1axFbxKTO4p1TgkgAJhQbLXNV3UeLfERPgdd/n/VBl/xQ8M79aTTcUBQylk6QC9P1ygEWcAnTYSgab2AYvxnxyLWXMqxUp4xo6oYudTjSSukhfqYBk9Nohc4CncoJ4vuk2lPwDyQEpAbU8c8AWtO1VGNkV2PkNlLOL2Mw8RJnh4Yc9EhD399LpcedHJToB3eCaArfcWPaO0xzLn0QYDgngoKQbrrVfDrCJUzw7VKCToWeU5UdTXU/Fvec4cCoFxn0Zka3HoGniZbE+r1PJi9fTCuDT6z6Bi/c9VgnPqLIvKMOu5tAoZGAxD9w89Ql+9r3vYP3+bRTX5rGdWWJT0+SUF4+5znNNjlrdpOyl3qfXrUkCRAH83Ybh2ft0gj1X9uyEgL1jvj8qdyHLk1Upquwd6CW06NEuPSyZXkxCQUxlfd9W4NuM0cimUpjEWh6JYPJT3pcqwCRoVbaZCLexNX8P/+sbf4l/+8f/Bv/7G3+u1LC9PIeGzoaJAxE3ORLw0Qi8pcpdnO0tZ0yAqeQ/QQB/lwpw906C3JFtCwGyf9fbb6ih90mMY5qqbrtsXkJ6TwjosPwIyJaUPoIWiyTR0dMtV2d5W8fBn7yOb3/zr7A+P6PuuVSPSwLsmjRDW0oB5dXH+A9/+u/wJ3/w+/ju178Gbekh8o/uol4qcSDqKiWMursEfCr1OPbDEWgV+05shhUMhTjN8Pw9CQhTAuJNyvEU99z+nQwqVoVlq5yDV84i1IpoMZ7bbgy0Te9GrpiOyKkrT3dZnn7x5mv4H3/xdbz0+7+Hv/nzr6mfc/i7thgToEEC6tk1mIz9S0fex/e+/l/w4KOD0G9dQGn6MhukrFKAkjjjX9mE580EvJWCTklwVAIkAf7Q/lwCuBMkO7d7bWKI90PK33VcJit6v5RFUN5CQABNq4qWXVdEtMTjLG+RLTW+wuyew4DkvPGtv8W//lf/Ev/+yy/he3/xNbbDVdh1NkD8vlmWLpBN0NYqqmtP0GAV0J7OoU7wtQvHUbl9CVp+W43EioCJELAmvG+lgL0JAmzxPivE5xLABxKyhShb1Xvt5Eh/L0nQrtfppS04lKuvCCihSS9HVo1WV6s0N4HB3oAAPXo02lpGfuoKXiPwH//Vn2HzwZRKfCZJNGh6PoP69hrqG0uori6g+GQWhYd3UJq6jNLN8yg9uA2tzEohCkhCQHJBGvPWRNIz07LnNEfeN21/rICGux8BXV8GHe7SvKiAdjzGythqltm38w07BOYzBISAkN5sMqE1uYaMa5+J0SN4RdD6E/gPbqF57wailUdwSIZNuRtS8/k3dALXsquobz5FjeDLS3MoPL6PPCtA/s5VFGauo8DEaBgmCWjH4GU1vbjNTYAq8F6a9Jqx5xX4QK2KAP68vr8CJgiY9HwywwsJMrI2CpQsBxaHSU1ygKcIqCiTiuBrUh3yLJGUbGED7uo83Ie3Yc9cgzk3BXNtATo7PZ3ZXaMp4BuLBP8YFSa8IsHm6fEcweduX0Rx5iYT41K8y6Pin5sjBSrr/k3Ym2vsBzqxl5PYt2yxYOz5CQLk97XGZxEwGQLK88kmZSuWv+v67NUzMOg1my2rS0969aKaAaQf8LQCgec42GzRWNM53VmZRZgrczCezqLBtbHxBBrreo1yr1EdVQHOeC89eYDCozv0/A1sT11CjtIvT19BiUowND32uoRAhSH2aBrR3E24d6/AYnyPpJ543rSCCeATCqB66vsqIEoU0FGPq0aeT7esFAFMgPXsOkwmK5sdmxDgitT1YuL5HN/gFltajrT5NTQ41emZJ9A3HqPOhkastvqIoB+hwtpeXpplvN8j8LvIz95C/t41gr+IvMT9rYvM/ldZPrNwWP5Ud0cS3McPEE6dp52Df/U4rNw2d4W7lD9nfoZFo8G9AKeZEBAmqyRBbyhls27uQ0AQxQoI5Hnd87u2SgE7sC323BkC21yGmVmhFDdVlhfPu5zc7EqWiW0TBsHrW0sEvkDQc6gu36e879HLd5UVH0+j+GgKhTnG+YMbyN2j3OnN3O0LKNw8R/AsfQwBLZuJM79kfFGAbsG58in8i0cQXPgYwfGDMB7PwTJseGsrCB7fg3frPIzVVTQY75L9hYAGTScBkiNqhr8PARICarRlCEw8qopDQIgYUG42B5UVyvgpDMauzTzgMA+IAiTuLZXcNtDYZnxvPkF99SGB30V5/jZKszdQvH8NhXtXkJ+hEXD+ziXkpy8Q+HkUbhE4vV+8FWd9o1ZTjU860tq8NrPbcI4egH/sHQSfvAP/4A9hnfoIIdXTunsZ0cxlhJeOwnxwBw2P47MoQrxPAjR2ggYrR3U/Arj7wr1IIaA7VElvwvuxDZQCahsr0NeX0KCZWyuqd/e0uC2WzG4U1il9EsBYry7PorQwheKD6wQrQE8hd+skvXySMhc7gfz1Eyjc+BSF658ie/FXyFH2tu1R9p046dGTjkx1QsD6Gpx3/gH+uz9E8IsfwH/nNTTPfozozGE0T3+AJkPC47WZySoF6JMEMAcYJLPa2I+AZkJAkwqIxmUv3bGVLSrXDUgA6/XaIjSWrAYTmcmEKOClGhjsDRpCAPODtsnMzrJXXriDAgnYvn0G2WufIHvlCDIXPkTm7CFs8k2vf/ou1o6+jdUjB7B86J+YBO/AE7KdICZA6jyvLUmAJQ5Nb30H3ut/j+DNv0f4/psIP/5nrj9C85O3EZw4CPvyKZUIY+BM2gwDzUoIcIWAfXIAt554UmNHwA7HwHvJU5rEOE9XMxuoriygtjwPjV2bkVmmCjIqGZpJbW+oHMBtLc701eWHKM1PEdgVZG+fRubyUWyc+QCrjN+Vjwn6w58R+I+xcvin2Pz0A9UwGQ1byd9S21ky+jL+I5KyxlH5p9+F8+a34f/D/0Twk28jfOf7CA+9hfDIP8P++CAaW9uUf6TkPwGeye9zCPBTAppyIGESfGfi8XQPNbakxaV5VJ8+Qn3lMcOBrSvBqviXgUaaG5Y/1eBknpIECQUq4ckMCswDuTsXkb1+EpnzHykFbHz6HjaOv4vNE+9h6/RHyF89g+r8LMxqjaHgKzMLJeiXL8A4dIAS/xjOoZ/CeeNb8F79a/g/4nrwH2F/ehj6Gv+3E4NXoBX42OpmMJSwqHwuAXI6o9UbP6RIDyPI/j6boUad209Lj1EmARVajSQISGlsFPicEJBYbi1pdpZUlyeNTmmeIcFaX5AkyKyfu3EauaufIn/pOPIXjqF46SQqQsK1s9CunYN24QS0T96DRQuuX4B38kM4770F659ehfl//jsaP3sN+o3LMDWDnue8b7rPgY9VUKMCdIbU/gSEHVfO5RDwUHm+9eyj6fTprIyjxbVlpYLS4kPVukozU2c3Jx7XxPOsDjERXBkOmlQFCQlWjjrDRpRTpyqqT+6jyuanyla5evcaapR/jfW/zj6gcfUUGhc+gXXlFLyZGwhmp+Gd+xXsd38C6+0fwvzlmzDu3YHeoNQl4zNRxp4P9jQhQBRQ1p299wO4YWg3qQBuRQ9H3m92RuD95Lm8qKNeLGJ78RHyMrSwgyvRs5WVedXZ1aXLkyog3s/HZGgkQ1OKYJXgHGHwtcHR1yBhDZn+ns6jsfAQBttgc24a1sMpOCTFeziNgPf8uzfgnD8OW5TwSxLw8zdgHP8gbnxctcujMn7q7boVoqZWMV9dV0mARgJKDXfvHSF2WZZ0ewQ5TIHHiS8+izN6VMV7DqtBbmURucU55Nh8iBUXHqDM7q7KXr8mJLDfr28vqz2++rYQIBViK34KxHHa4ERp5jZhkQiLvYW9xm2v5QU4Tx6y27sHl92hN3sH7u0rcDgS28c+gHX4bZjMA+aH76Bxl72CG8c7R92JhBc8G/sxeFQMb6gxP5T0ffYEue2sy17gJAEp6PRUhp+cxfFFBdUqsovcr1uYxRZH1+25GeT5xkuLD6gGypsVoMZSWJdEuLWiJj59myWSoMUMkmLyta0IWIYjBDx9TAJm4fDvORyC3NtX4TAP2GeOwPrwAIz3fwbrOOv8uRNoVOosc+HI8/Vxsos9b4rsBXxKgIRACyXN3XtX2AqiinSCioAolfweB5HkOEpyJKW4lUH28Syyj+4h82CaRExje34a+YUZEjFLRTxS+aFGVdTXF6EzB4g1WDqV8dogcIuet6gmmwTa/BvW3euwb15Q8W+e/5WSu/Hh27COvQ/75EdoLHPGcGVzw5XyNgI96fVY9iPwkvyGkiRLmrX3cwEeL8vKjhCz/W4s+4SEiTyg9uaTbWlbDhywROVWl7mR+QBbVMAmJ7dNxu4Wx99txnJu/i4KC/fZ/8+yApAM9g711Bj3Gu/pjP2GzPsEbty7CZOdoHnjHAx2hQ2WPO0ky9unh2CeogpOHIbGxFdlzNc0tuUcfGokgQlOeVszQxXzqezHFkgI7BocnYvaPk+GLL/1VHaFecRsdyT75tjE6+NDB7Lp4KspS+OAkl1ZQoYkZObuYuP+LWxQvuvM3JsElCEp27NTyDGe88zkRVqZr8vcFarwe1X+TI0VoH6b+34EXqfX6+c/gcaeoE7w9TP0OHOAeeooane4TV7RUSxrKFUbKNdNVHSbzY0rQw4tln1NgfYSi0koG/6uEfZJgLP3s0GerbkrD0Yo8Z30oaQ3IX1Hnb1J9uHUfM16y46txjdRLtewtcxHWY8fYuvRfZIwhXVm7jVKeYO2OX0NGW5vbd26xG7wIrY57eUo8TytcP0cilfOoMT6Xz5/DGV6vcL+vkoS6pdOwLh8Avq5Y5wWp5DZyiObZQXKl5AvVhUZpZqBCtUgqqiK1J/x/NgqZrBjsZssNfy9nw5T1mflaCVPWz5HQBzv6XETtcUsbSbBV2sNlAg+ly9gcyuL1cVFbnmTBHZyW3P3GBLTVALVwGS2ceMi1q+fxwaTWoaNToY9+xYte/Ekts9zIGKZK3ItsRmqXjkJjcToV88if/kMlqZvYWHhCZafLmNtLYNMJoftnJBQUySU6xZj3JU4F0+L3BUZE+Dl/g7bBakCe58PoKzVCZH43G17dPJSwLvjw0bxBoPEnU7PV9gV5svYEvCra+pNzs7MYI5veJmxujl7FxlKfnPmFlVAJdy6oojYYJe3eZVzwZXT2L50il3gaZSunEXlxnlUSVKRoNfPHsf82VO4d/0qHkxPYf7+DBbnF0jCGjbWsvyfBSqhgoKEQ43vhSoo6y7KjTjpKTUwJAS8MsMfMAKYBL2D+yngFTlk7CkC4rKnwCfHzlzZjJSTFrLBQAXUGfuVKuORUsxm8/TMBhZJwMN79zB14zqunT+L66dP4s65U3h0+TyeXr+EVdoG29lNgszQw1v0cPbyaWxdPIV1ev/JqV/h/rEjuHHkI1w9ehQ3T5/GzOXLmL19C/MPHmDx8SJWnq5jYz0mIJevxvlAEeCQAMZ6gwlQgKfGxFilkYRBwGPfxfo+Z4Qo76/KkXMmu11PeT2O+5iEttqGdtXj5nifXTccVDX+YyajmIQc1tc3sLS0hEcP5zAzPY0bly7h8qlTuHDsGM4d+RjnjxzGxY8P44qyQ7j80SFcPPwBzr7/f3Hq/fdw5jBff3IUN06dxp0Ll3D/2k08nL6Dx7NzJHeJ4DewsbE98n6+pKkcwNJG4AwBXcpdSkA4AT6Ue7vkQKrA3qfE5Pwcvd1Xh5J40FidtEyIUNdeogIvns+5xybP2ZQSqnwT5XId+UJZqWFjI4OVlVUsPlnC40fzeHj/gSJk6uZN3L56Dbfo1esEKHbr0mXcvnIVd2/cxL1bU5i9M0O5P8TC3AI9voTlpVWsrmzGwDMEnuNBCMZ+QRIgE3BpJP00/mPAsfTj67IRDKtmUxTRz9f2OScoJygJeFEOEjHed1PPKyWkR08TAtJn76btKSKkIalJUqyTCIZFqcQ3WKjwlEcRWWbuTe7QbGxmqJBNFSqrq+tYWV7DcmKrK+u0DQVUkpxIfHMzx2SXxxazflZAK4/XUaDiYuD0ui7gPRX3YtUJ0KnnhRB+b9cKB6hYweK7+50UjcOg9bock2E47IykT+De6NxtXAad5DF0/Cgq3XX1Y0WwOanrcXmssEqUpVKIt5gwi1RJUZFTRZ6ABFSuEFte7onRu+LhvPwc41s8XRTQojJ6u6Iz1huOkrx4XXV5KulNJDwrJiC1SsPfCfhJk5IZvP6Zh6XlNDU3P1peDHyYgh51f3s9k3PGz+TUMzgzmcxIhpYSQtNISp1eq5IYsYoiKF2N8T3JK9JbJB4WwMpUmXNViSsbqdyDuNwZY8+niU88XzXU62HV4gMRt9XaLmtf+dxPi3ALSn1ewHWjfnraWuJ/EvwzBxBHz+XHT2TS7WgjvU6JISF6QszzVpcwUuYlTU1ipqdAjz3tj1rfqiLgOW8n4McW9Js8+FHUg8/+vED6SYrp6aUvMRk+kZJIoH1KfZiCdtxJEpqjkxkC3knMTtRgJTZ6UhM/oX3REsXUR/P7eJipmWGyjpua0bXhJ8POcwSkSbARDJn8+iL9itF8Irg+8xMj8WdqXlXsFAraS/TkkuQDaY0JcsCnr7ty6toanchIjqVMALdT0CkJ9sQjqsQaVvAMAekcX9vTwgmwE8AnPP9Mxqfc2QfsEvygbkc74vmC7i2tE88kvl/vg1N594ua7h6gt7tyfI5b5sNkEBIiBgQ4IOABQe7aiclJLGPSuBUtz+W5PR2vidHjymSrmtPbUDPjlZ5nuRLzh7KFJatsZIys4XL1dwl0l97dJegBrwfS5Mg9iXUr7A99Njz8XjdftQ7kiePX/tTYXp8bLNbNP6pp7ht8w8sEOJAHJPJJJDl43JPP8cnn++Qhiuwaq6Ns49Z5fIwlSZjJKo+wDZrs0alHWBOrrozP8Bg6GhOsMr6W+zLPG0Rn8sSYbJO77SF4CQFs+H0OOt6gUHeWtyv2G5mi+Zt9bnC/T45Kn1CtGl8uaY2XmcheYeI6qDecc7ye0UxnWU5gMp7Lmunp/J5Fs5nY3DoPJDxvHF992Z0VKyfr+LWrjEOLX+QGJle7pDuW7ORwkivLPF/QnOWi7s7ka865fN07mK+7r2RLjZdzfH+Tnwj5jT85+tuv3379//P1/wDfzaWqppFAUAAAAABJRU5ErkJggg=='
    const inject = ['slots']

    function XiaHuaLogoImg({ size = 24, className }) {
      return h('img', {
        src: LOGO_DATA_URI,
        alt: '虾滑',
        width: size,
        height: size,
        draggable: false,
        className,
        style: { width: `${size}px`, height: `${size}px` },
      })
    }

    function SidebarBrandMark({ size = 24 }) {
      return h(XiaHuaLogoImg, { size, className: 'xh-brand-sidebar-icon' })
    }

    function SidebarBrandName() {
      return h(
        'span',
        { className: 'xh-brand-sidebar-name' },
        h('span', { className: 'xh-brand-title' }, '虾滑'),
        h('span', { className: 'xh-brand-pill' }, 'V2'),
      )
    }

    function HeroBrandMark() {
      return h(
        'span',
        { className: 'xh-hero-brand' },
        h(XiaHuaLogoImg, { size: 36, className: 'xh-hero-logo' }),
        h('span', { className: 'xh-hero-title' }, '虾滑'),
        h('span', { className: 'xh-hero-badge' }, '游戏策划助手'),
      )
    }

    function apply(ctx) {
      ctx.effect(() => {
        if (typeof document === 'undefined') return undefined
        const prevTitle = document.title
        document.title = '虾滑 V2 · 游戏策划工作台'
        return () => { document.title = prevTitle }
      }, 'xiahua-brand: document title')

      ctx.effect(() => ctx.slots.inject('sidebar.brand.mark', () => ctx.slots.register(
        { name: 'sidebar.brand.mark' },
        SidebarBrandMark,
      )), 'xiahua-brand: sidebar mark')

      ctx.effect(() => ctx.slots.inject('sidebar.brand.name', () => ctx.slots.register(
        { name: 'sidebar.brand.name' },
        SidebarBrandName,
      )), 'xiahua-brand: sidebar name')

      ctx.effect(() => ctx.slots.inject('conversation.hero.brand.mark', () => ctx.slots.register(
        { name: 'conversation.hero.brand.mark' },
        HeroBrandMark,
      )), 'xiahua-brand: hero mark')
    }

    exports.inject = inject
    exports.apply = apply
    return module.exports
  },
  meta: () => ({
    stylesheets: {
      'xiahua-brand.css': {
        text: () => `
.xh-brand-sidebar-icon {
  display: block;
  border-radius: 6px;
  object-fit: cover;
  flex: none;
  box-shadow: 0 1px 2px rgba(15, 17, 21, 0.08);
}
.xh-brand-sidebar-name {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  line-height: 1;
}
.xh-brand-title {
  font-size: 14.5px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  letter-spacing: 0.2px;
}
.xh-brand-pill {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-state-business-primary);
  font-family: var(--ds-font-family-code);
  line-height: 1.2;
}
.xh-hero-brand {
  display: inline-flex;
  align-items: center;
  gap: 11px;
  padding: 4px 2px;
  user-select: none;
}
.xh-hero-logo {
  display: block;
  border-radius: 10px;
  object-fit: cover;
  flex: none;
  box-shadow: 0 2px 8px rgba(15, 17, 21, 0.08);
  transition: transform 0.22s var(--ds-ease-in-out);
}
.xh-hero-brand:hover .xh-hero-logo {
  transform: translateY(-2px) scale(1.03);
}
.xh-hero-title {
  font-size: 25px;
  line-height: 32px;
  font-weight: 600;
  color: var(--dsw-alias-label-primary);
  letter-spacing: 0.3px;
}
.xh-hero-badge {
  font-size: 12px;
  line-height: 18px;
  font-weight: 500;
  padding: 2px 9px;
  border-radius: 9999px;
  corner-shape: round;
  background: var(--dsw-alias-state-business-tertiary);
  color: var(--dsw-alias-state-business-primary);
}
/* 接管欢迎页主视觉后，隐藏 DSH 紧邻的「探索未至之境 预览版」标题组 */
span:has(.xh-hero-brand) + span {
  display: none !important;
}
`,
      },
    },
  }),
})